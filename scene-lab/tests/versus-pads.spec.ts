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

  // South joins, the confirm after release answers the mode row, the next confirm
  // readies the seat. No mouse on the roster.
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'pad:1');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');

  await press(page, 1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'pad:2');
  await press(page, 1, 15);
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await press(page, 1, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await press(page, 0, 0);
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

test('a CPU visit keeps seat p2 free: a second pad cannot join or steal the seat', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(60_000);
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

  // One pad drives the whole entry: join, walk the focus to «Против CPU», answer.
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('#versus-modes')).toBeHidden();

  // The second pad gets no seat: the CPU slot is not a device slot.
  await press(page, 1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('.versus-select-seat-p2')).toHaveAttribute('data-cpu', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');

  // The visit answers twice through the one pad: own fighter, then the CPU
  // pick — one dpad step chooses the Worker brain, the next South arms it.
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await press(page, 0, 15);
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await press(page, 0, 0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');

  const fight = page.locator('.versus-fight');
  await expect(fight).toHaveAttribute('data-p1-device', 'pad:1');
  await expect(fight).toHaveAttribute('data-p2-device', '');
  await expect(page.locator('#versus-devices')).toHaveText(/^Клавиатура 1 · CPU$|Геймпад · CPU/);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });

  // The stray pad presses nothing into the match; the CPU fights on its own.
  const workerX = () => page.locator('#arena').getAttribute('data-worker-x');
  const before = await workerX();
  await setButton(page, 1, 15, true);
  await page.waitForTimeout(1200);
  await setButton(page, 1, 15, false);
  await page.waitForTimeout(100);
  await expect.poll(workerX, { timeout: 8_000 }).not.toBe(before);

  // Losing the human pad holds the match; the CPU seat owes no device.
  await connect(page, 0, false);
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(fight).toHaveAttribute('data-p1-lost', 'true');
  await expect(fight).toHaveAttribute('data-p2-lost', 'false');
  await expect(page.locator('#versus-notice')).toContainText('P1');
  await expect(page.locator('#versus-pause-devices span[data-seat="p2"]')).toContainText('CPU');
});

test('a CPU visit frees a pad that joined p2 early: its hold and loss change nothing (#347)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(90_000);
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

  // The first pad takes p1; the second joins p2 before any mode answered.
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'pad:2');

  // The row answers «Против CPU»: the early p2 join leaves with the mark.
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'false');

  // The freed pad cannot take the CPU seat again.
  await press(page, 1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'false');

  // The one pad answers the visit twice: own fighter, then the CPU pick —
  // one dpad step chooses the Worker brain, the next South arms it.
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await press(page, 0, 15);
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await press(page, 0, 0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');

  const fight = page.locator('.versus-fight');
  await expect(fight).toHaveAttribute('data-p1-device', 'pad:1');
  await expect(fight).toHaveAttribute('data-p2-device', '');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });

  // Buttons held on the stray pad strike and pause nothing; the CPU fights alone.
  const workerX = () => page.locator('#arena').getAttribute('data-worker-x');
  const before = await workerX();
  await setButton(page, 1, 15, true);
  await page.waitForTimeout(1200);
  await expect.poll(workerX, { timeout: 8_000 }).not.toBe(before);
  await expect(page.locator('#pause-card')).toBeHidden();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await setButton(page, 1, 15, false);
  await page.waitForTimeout(100);

  // Losing the stray pad pauses nobody: the CPU seat owes no device.
  await connect(page, 1, false);
  await frames(page);
  await expect(page.locator('#pause-card')).toBeHidden();
  await expect(fight).toHaveAttribute('data-p2-lost', 'false');
  await expect(fight).toHaveAttribute('data-p1-device', 'pad:1');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  // The human pad still pauses, reclaims its seat with a press and resumes.
  await connect(page, 0, false);
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(fight).toHaveAttribute('data-p1-lost', 'true');
  await expect(page.locator('#versus-notice')).toContainText('P1');
  await expect(page.locator('#resume')).toBeDisabled();
  await connect(page, 0, true);
  await frames(page);
  await press(page, 0, 0);
  await expect(fight).toHaveAttribute('data-p1-lost', 'false');
  await expect(fight).toHaveAttribute('data-p1-device', /^pad:/);
  await press(page, 0, 9);
  await expect(page.locator('#pause-card')).toBeHidden();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
});
test('a fresh LT strike fires while the resume button is still held (#370)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    // P1 keeps light on LT and jump takes South, so the resume button keeps
    // driving a combat action under the fight layout.
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1,
      difficulty: 'warmup',
      controls: {
        gamepad: { p1: { light: [6], heavy: [2], leadKick: [1], rearKick: [3], block: [4, 5], jump: [0], dodge: [7] } },
      },
    }));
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
      connect(slot, connected) { pads[slot]!.connected = connected; },
    };
  });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await frames(page);

  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  // Own fighter, then the CPU pick: the same South answers both levels.
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await press(page, 0, 0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });

  // Pause and resume with South held: the confirm press never becomes a strike.
  await press(page, 0, 9);
  await expect(page.locator('#pause-card')).toBeVisible();
  await setButton(page, 0, 0, true);
  await expect(page.locator('#pause-card')).toBeHidden();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  // The LT front right after the flip strikes while South is still held.
  await setButton(page, 0, 6, true);
  await expect(arena).toHaveAttribute('data-player-action', 'jab', { timeout: 3_000 });
  // Holding both buttons repeats nothing: the jab ends and stays ended.
  await expect(arena).toHaveAttribute('data-player-action', '', { timeout: 8_000 });
  await frames(page, 8);
  await expect(arena).toHaveAttribute('data-player-action', '');
  await setButton(page, 0, 6, false);
  await frames(page, 3);
  await expect(arena).toHaveAttribute('data-player-action', '');

  // The released resume button acts again under its own combat action.
  await setButton(page, 0, 0, false);
  await frames(page, 2);
  await setButton(page, 0, 0, true);
  await expect.poll(async () => Number(await arena.getAttribute('data-player-y')), { timeout: 5_000 }).toBeGreaterThan(0);
  await setButton(page, 0, 0, false);
  await frames(page, 3);
});
