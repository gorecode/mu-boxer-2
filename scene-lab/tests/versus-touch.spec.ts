import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { waitFighting, waitNextLaunch } from './versus-ko-drive.ts';

/**
 * «Против CPU» on a touch-only device (#455): a finger answers the lobby seat,
 * the match shows the real device, and the screen's own panel drives movement,
 * strikes, block, pause, the rematch and the exit. Every step is a real touch
 * event — `tap()` for a press, Chrome's touch pipeline for a hold — and the
 * fake clock advances the simulation. Keyboard and two-human joins keep their
 * device assignments under the same touch taps.
 */
const origin = harness.previewBase;
const PRIMARY_ACTIONS = ['left', 'right', 'down', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick'];
const panel = (action: string) => `.versus-fight .touch-controls [data-input="${action}"]`;

async function openLobby(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  })));
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').tap();
  await expect(page.locator('#versus-select')).toBeVisible();
}

async function openTouchCpuMatch(page: Page): Promise<void> {
  await openLobby(page);
  await page.locator('#versus-mode-cpu').tap();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await page.locator('#versus-seat-p1').tap();
  // The lobby names the device the finger really is; the CPU seat stays device-free.
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'touch');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('Сенсор');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Рабочий');
  await page.locator('#versus-ready-p1').tap();
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
}

async function runUntil(page: Page, limit: number, check: () => Promise<boolean>): Promise<boolean> {
  for (let elapsed = 0; elapsed < limit; elapsed += 20) {
    await page.clock.runFor(20);
    if (await check()) return true;
  }
  return false;
}

const idle = async (page: Page): Promise<boolean> =>
  ((await page.locator('#arena').getAttribute('data-player-action')) ?? '') === '' &&
  ((await page.locator('#arena').getAttribute('data-player-reaction')) ?? '') === '';

/** Chrome's own touch pipeline: a real finger that stays down until it is lifted. */
function touchFinger(page: Page, cdp: CDPSession): { down(selector: string): Promise<void>; up(): Promise<void> } {
  return {
    async down(selector: string) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} has a box`).not.toBeNull();
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: 1 }],
      });
    },
    async up() {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
  };
}

async function expectInsideViewport(page: Page, selector: string): Promise<void> {
  const viewport = page.viewportSize()!;
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} has a box`).not.toBeNull();
  expect(box!.x, selector).toBeGreaterThanOrEqual(-1);
  expect(box!.y, selector).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width, selector).toBeLessThanOrEqual(viewport.width + 1);
  expect(box!.y + box!.height, selector).toBeLessThanOrEqual(viewport.height + 1);
}

/** A visible box is not enough: the control must be the hit target at its own centre. */
async function expectReachable(page: Page, selector: string): Promise<void> {
  const reachable = await page.locator(selector).evaluate(element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return element.contains(hit);
  });
  expect(reachable, `${selector} is the hit target at its centre`).toBe(true);
}

/** Runs the fake clock until the live round stops fighting (the ending may still play). */
async function spendFighting(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  for (let i = 0; i < 900 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(250);
}

async function toResult(page: Page): Promise<void> {
  const host = page.locator('.versus-fight');
  for (let i = 0; i < 500 && (await host.getAttribute('data-versus-phase')) !== 'result'; i++) await page.clock.runFor(250);
  await expect(host).toHaveAttribute('data-versus-phase', 'result');
  await expect(page.locator('#versus-result')).toBeVisible();
}

test.describe('touch-only versus', () => {
  test.use({ hasTouch: true });

  for (const size of [{ width: 360, height: 800 }, { width: 844, height: 390 }] as const) {
    test(`a finger plays «Против CPU» at ${size.width}x${size.height}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      test.setTimeout(300_000);
      await page.setViewportSize(size);
      await openTouchCpuMatch(page);
      const arena = page.locator('#arena');
      const fight = page.locator('.versus-fight');
      const cdp = await page.context().newCDPSession(page);
      const finger = touchFinger(page, cdp);

      // The match names the real device and keeps the CPU seat device-free.
      await expect(fight).toHaveAttribute('data-p1-device', 'touch');
      await expect(fight).toHaveAttribute('data-p2-device', '');
      await expect(fight).toHaveAttribute('data-touch-seat', 'p1');
      await expect(page.locator('#versus-devices')).toHaveText('Сенсор · CPU');

      // The arena and the primary panel share one screen without a scroll.
      await expect(page.locator('.versus-fight .touch-controls')).toBeVisible();
      const metrics = await page.evaluate(() => ({
        documentHeight: document.documentElement.scrollHeight,
        documentWidth: document.documentElement.scrollWidth,
      }));
      expect(metrics.documentHeight).toBeLessThanOrEqual(size.height);
      expect(metrics.documentWidth).toBeLessThanOrEqual(size.width);
      await expectInsideViewport(page, '.versus-fight .arena-shell');
      const shell = await page.locator('.versus-fight .arena-shell').boundingBox();
      expect(shell!.width / shell!.height).toBeCloseTo(16 / 9, 1);
      for (const action of PRIMARY_ACTIONS) {
        await expectInsideViewport(page, panel(action));
        await expectReachable(page, panel(action));
        const box = await page.locator(panel(action)).boundingBox();
        expect(box!.width, `${action} width`).toBeGreaterThanOrEqual(44);
        expect(box!.height, `${action} height`).toBeGreaterThanOrEqual(44);
      }

      // A held finger walks the seat.
      const beforeWalk = Number(await arena.getAttribute('data-player-x'));
      await finger.down(panel('right'));
      await page.clock.runFor(600);
      await expect(page.locator(panel('right'))).toHaveClass(/active/);
      await finger.up();
      await page.clock.runFor(50);
      expect(Number(await arena.getAttribute('data-player-x'))).toBeGreaterThan(beforeWalk);

      // A tap strikes, and the fighter comes back to idle after it.
      expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready to strike').toBe(true);
      await finger.down(panel('light'));
      const punched = await runUntil(page, 400, async () =>
        ['jab', 'cross'].includes((await arena.getAttribute('data-player-action')) ?? ''));
      await finger.up();
      expect(punched, 'the touch light button strikes').toBe(true);
      expect(await runUntil(page, 2000, () => idle(page)), 'the punch recovers').toBe(true);

      // The block button raises the guard.
      await finger.down(panel('block'));
      const blocking = await runUntil(page, 400, async () => (await arena.getAttribute('data-player-blocking')) === 'true');
      await finger.up();
      expect(blocking, 'the touch block button raises the guard').toBe(true);
      expect(await runUntil(page, 1000, async () => (await arena.getAttribute('data-player-blocking')) === 'false'), 'the guard drops with the finger').toBe(true);

      // Pause and resume are touch buttons of the same match.
      await page.locator('#pause').tap();
      await expect(page.locator('#pause-card')).toBeVisible();
      await expect(page.locator('#versus-pause-devices span[data-seat="p1"]')).toContainText('Сенсор');
      // The card owns the screen while it is open: the panel stops drawing under it.
      await expect(page.locator('.versus-fight .touch-controls')).toBeHidden();
      await page.locator('#resume').tap();
      await waitFighting(page);
      await expect(page.locator('.versus-fight .touch-controls')).toBeVisible();

      // Two lost rounds reach the result board; the rematch keeps the touch seat.
      await spendFighting(page);
      await waitNextLaunch(page, '2');
      await waitFighting(page);
      await toResult(page);
      await expect(page.locator('#versus-result-score')).toHaveText('0 : 2');
      await page.locator('#versus-rematch').tap();
      await expect(page.locator('#versus-score')).toHaveText('0–0');
      await expect(fight).toHaveAttribute('data-p1-device', 'touch');
      for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
      await page.clock.runFor(3600);
      await expect(arena).toHaveAttribute('data-phase', 'fighting');
      await expect(page.locator('.versus-fight .touch-controls')).toBeVisible();
      const beforeRematch = Number(await arena.getAttribute('data-player-x'));
      await finger.down(panel('left'));
      await page.clock.runFor(400);
      await finger.up();
      expect(Number(await arena.getAttribute('data-player-x')), 'the rematch is playable by touch').toBeLessThan(beforeRematch);

      // The exit leaves the match for the main menu.
      await page.locator('#pause').tap();
      await expect(page.locator('#pause-card')).toBeVisible();
      await page.locator('#versus-quit').tap();
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
    });
  }

  test('the panel and the pause guide follow the fighter the touch seat picked', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 844, height: 390 });
    await openLobby(page);
    await page.locator('#versus-mode-cpu').tap();
    await page.locator('#versus-seat-p1').tap();
    await page.locator('#versus-card-worker').tap();
    await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
    await page.locator('#versus-ready-p1').tap();
    const arena = page.locator('#arena');
    for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
    await page.clock.runFor(3600);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');

    // A human Worker seat gets the Worker macros and its own leg names; the Boxer
    // macros and the Boxer's jump stay out of the panel.
    await expect(page.locator(panel('lowHigh'))).toBeVisible();
    await expect(page.locator(panel('thrust'))).toBeVisible();
    await expect(page.locator(panel('crouchKick'))).toBeHidden();
    await expect(page.locator(panel('up'))).toBeHidden();
    await expect(page.locator(panel('leadKick'))).toContainText('ПОДСЕЧКА');

    // The pause guide prints the panel's own button names, not keycaps.
    await page.locator('#pause').tap();
    await page.locator('#pause-guide').tap();
    await expect(page.locator('#versus-guide-list')).toContainText('УДАР');
  });

  test('keyboard and two-human joins keep their devices under touch taps', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 360, height: 800 });

    // A key answers the CPU seat: the seat stays a keyboard seat and no panel appears.
    await openLobby(page);
    await page.locator('#versus-mode-cpu').tap();
    await page.keyboard.press('KeyJ');
    // The paused fake clock needs a tick for the select loop to see the join.
    await page.clock.runFor(100);
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'keys-p1');
    await page.locator('#versus-ready-p1').tap();
    const arena = page.locator('#arena');
    for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
    await page.clock.runFor(3600);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');
    await expect(page.locator('.versus-fight')).toHaveAttribute('data-p1-device', 'keys-p1');
    await expect(page.locator('.versus-fight')).not.toHaveAttribute('data-touch-seat');
    await expect(page.locator('.versus-fight .touch-controls')).toBeHidden();

    // Two humans keep the two keyboard groups, whatever the taps that answer them.
    await openLobby(page);
    await page.locator('#versus-mode-two').tap();
    await page.locator('#versus-seat-p1').tap();
    await page.locator('#versus-seat-p2').tap();
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'keys-p1');
    await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'keys-p2');
    await page.locator('#versus-ready-p1').tap();
    await page.locator('#versus-ready-p2').tap();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
    for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
    await expect(arena).toHaveAttribute('data-phase', 'countdown');
    await expect(page.locator('.versus-fight')).toHaveAttribute('data-p1-device', 'keys-p1');
    await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-device', 'keys-p2');
    await expect(page.locator('.versus-fight .touch-controls')).toBeHidden();
  });
});
