import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * A keyboard or pad answer reveals its card (#541): the roster strip scrolls
 * its own area just far enough for the answered card, name and seat marker,
 * while the page stays put and the answering control keeps the focus. The
 * traversal wraps at both ends on the narrow dock and after a rotation. Real
 * keys and an API-emulated Standard pad; viewports are set explicitly.
 */
const origin = harness.previewBase;

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
  };
}

const padInit = (): void => {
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
};

const setButton = (page: Page, slot: number, index: number, pressed: boolean): Promise<void> =>
  page.evaluate(({ slot, index, pressed }) => {
    (window as unknown as PadsWindow).__pads.setButton(slot, index, pressed);
  }, { slot, index, pressed });

/** One clean press-release edge; the adapter reads pads every frame. */
async function padPress(page: Page, index: number): Promise<void> {
  await setButton(page, 0, index, true);
  await page.waitForTimeout(80);
  await setButton(page, 0, index, false);
  await page.waitForTimeout(80);
}

async function frames(page: Page, count = 3): Promise<void> {
  await page.evaluate(async times => {
    for (let i = 0; i < times; i += 1) await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
  }, count);
}

const pageScroll = (page: Page): Promise<{ x: number; y: number }> =>
  page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));

const focusedId = (page: Page): Promise<string> =>
  page.evaluate(() => document.activeElement?.id ?? '');

const stripScroll = (page: Page): Promise<number> =>
  page.locator('.versus-select-roster').evaluate(node => node.scrollLeft);

/** The answered card sits whole inside the strip: card, name and seat marker, and it is hit-reachable. */
async function expectRevealed(page: Page, seat: 'p1' | 'p2', character: string): Promise<void> {
  const card = page.locator(`#versus-card-${character}`);
  await expect(card).toHaveAttribute(`data-${seat}`, 'cursor');
  await expect.poll(async () => card.evaluate((element, seatName) => {
    const strip = element.closest('.versus-select-roster');
    if (!strip) return false;
    const bounds = strip.getBoundingClientRect();
    const inside = (target: Element): boolean => {
      const rect = target.getBoundingClientRect();
      // The desktop dock tilts a third of a degree; the tolerance absorbs its AABB.
      return rect.left >= bounds.left - 2 && rect.right <= bounds.right + 2
        && rect.top >= bounds.top - 2 && rect.bottom <= bounds.bottom + 2;
    };
    const name = element.querySelector('.versus-select-name');
    const mark = element.querySelector(`.versus-select-mark-${seatName}`);
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return inside(element) && !!name && inside(name) && !!mark && inside(mark)
      && hit !== null && element.contains(hit);
  }, seat), { timeout: 5_000 }).toBe(true);
}

test('arrow traversal reveals the human seats, wraps and survives a rotation', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports are set explicitly');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();

  // The first seat walks the whole strip through its own keyboard group and
  // wraps at the end; the arrows belong to the second seat's group, so the
  // answers here ride the same pulses the issue reported.
  const seat = page.locator('#versus-seat-p1');
  await seat.focus();
  const focusBefore = await focusedId(page);
  const still = await pageScroll(page);
  for (const character of ['worker', 'officer', 'animator', 'slider', 'grandma', 'bandit', 'angelika', 'boxer']) {
    await page.keyboard.press('KeyD');
    await expect(seat).toHaveAttribute('data-character', character);
    await expectRevealed(page, 'p1', character);
  }
  await page.keyboard.press('KeyA');
  await expect(seat).toHaveAttribute('data-character', 'angelika');
  await expectRevealed(page, 'p1', 'angelika');
  expect(await focusedId(page)).toBe(focusBefore);
  expect(await pageScroll(page)).toEqual(still);

  // The second seat answers through its keyboard group; the strip follows the same way.
  const p2 = page.locator('#versus-seat-p2');
  await p2.focus();
  for (const character of ['worker', 'officer', 'animator', 'slider', 'grandma', 'bandit', 'angelika']) {
    await page.keyboard.press('ArrowRight');
    await expect(p2).toHaveAttribute('data-character', character);
    await expectRevealed(page, 'p2', character);
  }
  expect(await pageScroll(page)).toEqual(still);

  // After the rotation the landscape dock keeps the same promise.
  await page.setViewportSize({ width: 568, height: 320 });
  await page.keyboard.press('ArrowRight');
  await expect(p2).toHaveAttribute('data-character', 'boxer');
  await expectRevealed(page, 'p2', 'boxer');
  expect(await focusedId(page)).toBe('versus-seat-p2');
  expect(await pageScroll(page)).toEqual(still);
});

test('the CPU pick follows the keys across the strip and keeps the answer focused', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports are set explicitly');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();

  const still = await pageScroll(page);
  for (const character of ['worker', 'officer']) {
    await page.keyboard.press('KeyD');
    await expectRevealed(page, 'p2', character);
    expect(await focusedId(page)).toBe('versus-ready-p2');
    expect(await pageScroll(page)).toEqual(still);
  }
  // The wrap answers like any other move, both ways across the ends.
  await page.keyboard.press('KeyD');
  await expectRevealed(page, 'p2', 'animator');
  await page.keyboard.press('KeyD');
  await expectRevealed(page, 'p2', 'slider');
  await page.keyboard.press('KeyD');
  await expectRevealed(page, 'p2', 'grandma');
  await page.keyboard.press('KeyD');
  await expectRevealed(page, 'p2', 'bandit');
  await page.keyboard.press('KeyD');
  await expectRevealed(page, 'p2', 'angelika');
  await page.keyboard.press('KeyD');
  await expectRevealed(page, 'p2', 'boxer');
  await page.keyboard.press('KeyA');
  await expectRevealed(page, 'p2', 'angelika');
  expect(await focusedId(page)).toBe('versus-ready-p2');
  expect(await pageScroll(page)).toEqual(still);
});

test('an emulated pad drives the CPU pick reveal and wraps without the mouse', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  await page.addInitScript(padInit);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await frames(page);

  await padPress(page, 0); // South joins p1.
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await padPress(page, 15); // The dpad walks the mode row.
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await padPress(page, 15);
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await padPress(page, 0); // South answers «Против CPU».
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await padPress(page, 0); // South readies p1 and accepts the default opponent.
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await padPress(page, 1); // East/B opens the opponent edit.
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');

  const focusBefore = await focusedId(page);
  const still = await pageScroll(page);
  for (const character of ['worker', 'officer', 'animator', 'slider', 'grandma', 'bandit', 'angelika', 'boxer']) {
    await padPress(page, 15);
    await expectRevealed(page, 'p2', character);
    expect(await focusedId(page)).toBe(focusBefore);
    expect(await pageScroll(page)).toEqual(still);
  }
  // The wrap back to the first card parks the strip at its start again.
  expect(await stripScroll(page)).toBe(0);
});
