import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Issue #348: one Back closes one level. The seats answer re-opens the mode
 * row joined or not, the mode row exits to the menu with the versus item
 * focused, the pad backs out with East/B, and a held Escape closes a single
 * level. Real keyboard, one API-emulated pad — no physical controller.
 * Issue #372: East/B follows the same contract past a ready lock, and a
 * confirm sharing the pulse with Back never starts the match.
 * Issue #394: the shared confirm+Back fronts rise in one browser call, so one
 * pad read sees them together — the test tracks that read; a confirm on its
 * own poll still launches the match.
 * Issue #540: the CPU opponent pick is one level of its own. Cancel, Escape
 * and East/B return to the joined human fighter with its readiness cleared,
 * and a fresh Back then opens the mode row.
 */
const origin = harness.previewBase;

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
  };
}

/** `twoPads` also exposes the pad reads that saw its slot-1 South and East held together (#394). */
interface TrackedPadsWindow extends Window {
  __pads: PadsWindow['__pads'] & { sharedReads(): number };
}

const setButton = (page: Page, slot: number, index: number, pressed: boolean): Promise<void> =>
  page.evaluate(({ slot, index, pressed }) => {
    (window as unknown as PadsWindow).__pads.setButton(slot, index, pressed);
  }, { slot, index, pressed });

/** Sets every front in one browser call, so no frame can see one button without the other (#394). */
const setButtons = (
  page: Page,
  presses: ReadonlyArray<{ slot: number; index: number; pressed: boolean }>,
): Promise<void> =>
  page.evaluate(items => {
    const pads = (window as unknown as PadsWindow).__pads;
    for (const { slot, index, pressed } of items) pads.setButton(slot, index, pressed);
  }, presses);

/** Pad-list reads that saw the tracked pair held together; zero means no shared poll (#394). */
const sharedReads = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as TrackedPadsWindow).__pads.sharedReads());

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

/** `oneTrackedPad` also exposes the pad reads that saw its slot-0 South and East held together (#394). */
const oneTrackedPad = async (page: Page): Promise<void> => {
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
    let shared = 0;
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => {
        const south = pads[0]!.buttons[0]!;
        const east = pads[0]!.buttons[1]!;
        if (south.pressed && east.pressed) shared += 1;
        return pads.filter(pad => pad.connected);
      },
    });
    (window as unknown as TrackedPadsWindow).__pads = {
      setButton(slot, index, pressed) {
        const state = pads[slot]!.buttons[index]!;
        state.pressed = pressed;
        state.value = pressed ? 1 : 0;
      },
      sharedReads: () => shared,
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
    // Every pad-list read that finds slot 1 holding South and East together
    // counts: the shared front must exist for the Back-win pulse to be real (#394).
    let shared = 0;
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => {
        for (const pad of pads) {
          if (pad.buttons[0]!.pressed && pad.buttons[1]!.pressed) shared += 1;
        }
        return pads.filter(pad => pad.connected);
      },
    });
    (window as unknown as TrackedPadsWindow).__pads = {
      setButton(slot, index, pressed) {
        const state = pads[slot]!.buttons[index]!;
        state.pressed = pressed;
        state.value = pressed ? 1 : 0;
      },
      sharedReads: () => shared,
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

  // South and East land in one poll: the fronts rise in one browser call, so
  // no frame can see the confirm without the Back (#394). The tracker pins
  // the shared read the Back-win pulse needs.
  await setButtons(page, [
    { slot: 1, index: 0, pressed: true },
    { slot: 1, index: 1, pressed: true },
  ]);
  await frames(page);
  expect(await sharedReads(page)).toBeGreaterThan(0);
  await setButtons(page, [
    { slot: 1, index: 0, pressed: false },
    { slot: 1, index: 1, pressed: false },
  ]);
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

test('a confirm on its own poll still starts the match: only the shared front is guarded (#394)', async ({ page }, info) => {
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

  // The same South front without a shared East confirms on its own poll and
  // opens the arena step; P1's next South confirms the default arena and starts the match.
  await press(page, 1, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await press(page, 0, 0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
});

/** Closing the opponent edit keeps the human lock and previous opponent (#933). */
async function expectClosedEdit(page: Page): Promise<void> {
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'false');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'worker');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Рабочий');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
}

/** Back from the pick keeps the joined worker and drops only the ready lock (#540). */
async function expectJoinedPick(page: Page): Promise<void> {
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'worker');
  await expect(page.locator('#versus-seat-p1')).not.toHaveAttribute('data-source', '');
  await expect(page.locator('#versus-ready-p1')).toBeFocused();
  await expect(page.locator('#versus-ready-p1')).toBeEnabled();
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
}

test('Escape closes the CPU opponent pick into the joined fighter, the next Back opens the modes (#540)', async ({ page }) => {
  await openSelect(page);
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();

  await page.keyboard.press('Escape');
  await expectClosedEdit(page);

  await page.keyboard.press('Escape');
  await expectJoinedPick(page);

  // One more Back closes the seats level into the mode row.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
});

test('the CPU pick Cancel button is the same level as Escape (#540)', async ({ page }) => {
  await openSelect(page);
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');

  await page.locator('#versus-cancel-p2').click();
  await expectClosedEdit(page);
});

test('East/B closes the CPU pick level once, and reopening it never launches (#540)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on the desktop project');
  await onePad(page);
  await openSelect(page);
  await frames(page);

  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await press(page, 0, 15);
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await press(page, 0, 1);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');

  // East/B answers the pick level like Escape: the human lock and opponent stay.
  await press(page, 0, 1);
  await expectClosedEdit(page);

  // After a cancelled edit the next Back reopens the human fighter, not the match.
  await press(page, 0, 1);
  await expectJoinedPick(page);
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');

  // Confirm the human again, reopen the opponent edit, then a held East/B acts once.
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await press(page, 0, 1);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await setButton(page, 0, 1, true);
  await page.waitForTimeout(650);
  await setButton(page, 0, 1, false);
  await frames(page);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expectClosedEdit(page);

  await page.keyboard.press('Escape');
  await expectJoinedPick(page);

  // The next fresh Back closes the seats level.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
});

test('confirm and cancel sharing one pad read close the CPU pick without a launch (#540)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on the desktop project');
  await oneTrackedPad(page);
  await openSelect(page);
  await frames(page);

  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await page.locator('#versus-mode-cpu').click();
  await press(page, 0, 15);
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await press(page, 0, 1);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');

  // South and East land in one poll: Back wins, the pick closes, and the stale
  // confirm cannot arm the CPU match.
  await setButtons(page, [
    { slot: 0, index: 0, pressed: true },
    { slot: 0, index: 1, pressed: true },
  ]);
  await frames(page);
  expect(await sharedReads(page)).toBeGreaterThan(0);
  await setButtons(page, [
    { slot: 0, index: 0, pressed: false },
    { slot: 0, index: 1, pressed: false },
  ]);
  await frames(page);
  await expectClosedEdit(page);
});

test('confirm and cancel sharing one pad at the ready arena never start: Back reopens the last fighter and keeps the highlighted arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await twoPads(page);
  await openSelect(page);
  await frames(page);

  // P1 and P2 join and confirm through their own pads; the last confirm only enables Start.
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await press(page, 1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await press(page, 1, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');

  // P1 browses to the second shipped arena before the shared confirm+cancel press.
  await press(page, 0, 15);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-option-precinct-office')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');

  // South and East land in one poll: the stale confirm must not start; Back wins,
  // reopens the last confirmed fighter and keeps the other pick and highlighted arena.
  await setButtons(page, [
    { slot: 0, index: 0, pressed: true },
    { slot: 0, index: 1, pressed: true },
  ]);
  await frames(page);
  expect(await sharedReads(page)).toBeGreaterThan(0);
  await setButtons(page, [
    { slot: 0, index: 0, pressed: false },
    { slot: 0, index: 1, pressed: false },
  ]);
  await frames(page);
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();

  // P2's fresh confirm returns to the ready view without starting; P1's fresh
  // Start is the single explicit launch of the preserved arena.
  await press(page, 1, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await press(page, 0, 0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'precinct-office');
  expect(errors).toEqual([]);
});

test('a confirm batch that finishes the last fighter never starts the match; the next fresh P1 Start does', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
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

  // P1's confirm and P2's last-fighter confirm share one poll; P2 stays held.
  await setButtons(page, [
    { slot: 0, index: 0, pressed: true },
    { slot: 1, index: 0, pressed: true },
  ]);
  await frames(page, 4);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
  await frames(page, 10);
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
  await setButtons(page, [
    { slot: 0, index: 0, pressed: false },
    { slot: 1, index: 0, pressed: false },
  ]);
  await frames(page);

  // One explicit fresh P1 Start launches; P2 can no longer start anything.
  await press(page, 0, 0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'courtyard');
  expect(errors).toEqual([]);
});
