import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { pinRoundSeed } from './round-seed.ts';
import { waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { chooseCpuOpponent, confirmArenaStep } from './versus-arena-step.ts';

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
const pointer = (pointerId: number) => ({ pointerId, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1 });

// A synthetic click is only dangerous if the same point belongs to both
// the live touch control and a button on the subsequent pause card.
async function pauseOverlap(page: Page, action: string, target: string) {
  const button = await page.locator(panel(action)).boundingBox();
  const menu = await page.locator(target).boundingBox();
  if (!button || !menu) throw new Error(`Missing ${action} or ${target}`);
  const left = Math.max(button.x, menu.x), right = Math.min(button.x + button.width, menu.x + menu.width);
  const top = Math.max(button.y, menu.y), bottom = Math.min(button.y + button.height, menu.y + menu.height);
  expect(right, `${action} overlaps ${target} horizontally`).toBeGreaterThan(left);
  expect(bottom, `${action} overlaps ${target} vertically`).toBeGreaterThan(top);
  return { name: action, x: (left + right) / 2, y: (top + bottom) / 2 };
}

async function openLobby(page: Page, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
  }));
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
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
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await chooseCpuOpponent(page, 'worker', { touch: true });
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Рабочий');
  await confirmArenaStep(page, { touch: true });
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
}

/** Command column of every row in the versus pause guide, in list order. */
async function guideCommands(page: Page): Promise<string[]> {
  return page.locator('#versus-guide-list li > span:last-child').allTextContents();
}

async function runUntil(page: Page, limit: number, check: () => Promise<boolean>): Promise<boolean> {
  for (let elapsed = 0; elapsed < limit; elapsed += 20) {
    await page.clock.runFor(20);
    if (await check()) return true;
  }
  return false;
}

async function activeMove(page: Page): Promise<string> {
  return page.locator('#arena').evaluate(el => {
    const { playerAction, playerY, playerReaction } = (el as HTMLElement).dataset;
    return playerAction || (!playerReaction && Number(playerY) > 0 ? 'jump' : '');
  });
}

const idle = async (page: Page): Promise<boolean> =>
  await activeMove(page) === '' &&
  ((await page.locator('#arena').getAttribute('data-player-reaction')) ?? '') === '';

/** Chrome's own touch pipeline: a real finger that stays down until it is lifted. */
function touchFinger(page: Page, cdp: CDPSession): {
  down(selector: string): Promise<void>;
  downAt(x: number, y: number): Promise<void>;
  moveTo(x: number, y: number): Promise<void>;
  up(): Promise<void>;
} {
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  return {
    async down(selector: string) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} has a box`).not.toBeNull();
      await send('touchStart', [{ x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: 1 }]);
    },
    async downAt(x: number, y: number) {
      await send('touchStart', [{ x, y, id: 1 }]);
    },
    async moveTo(x: number, y: number) {
      await send('touchMove', [{ x, y, id: 1 }]);
    },
    async up() {
      await send('touchEnd', []);
    },
  };
}

/**
 * Slides the held finger onto the pause notice — a neutral spot of the card —
 * and lifts it there. The pause hides the panel under `visibility: hidden`, so
 * a lift from the captured button lets Chrome synthesize its touch click with a
 * fresh hit test, which would press whatever pause-card control sits at the
 * finger's position (#464).
 */
async function liftOnNotice(page: Page, finger: ReturnType<typeof touchFinger>): Promise<void> {
  const notice = await page.locator('#versus-notice').boundingBox();
  expect(notice, '#versus-notice has a box').not.toBeNull();
  await finger.moveTo(notice!.x + notice!.width / 2, notice!.y + notice!.height / 2);
  await finger.up();
}

/**
 * Several real fingers through Chrome's own touch pipeline: press them one by
 * one, slide one while the others stay down, then lift them in any chosen
 * order or all together — the release order that must not redefine the chord
 * (#471).
 */
function touchFingers(page: Page, cdp: CDPSession): {
  press(...selectors: string[]): Promise<void>;
  move(id: number, x: number, y: number): Promise<void>;
  lift(id: number): Promise<void>;
  liftAll(): Promise<void>;
} {
  const centre = async (selector: string): Promise<{ x: number; y: number }> => {
    const box = await page.locator(selector).boundingBox();
    expect(box, `${selector} has a box`).not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  };
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const held: { x: number; y: number; id: number }[] = [];
  return {
    async press(...selectors) {
      for (const selector of selectors) {
        const point = { ...(await centre(selector)), id: held.length + 1 };
        await send('touchStart', [...held, point]);
        held.push(point);
      }
    },
    async move(id, x, y) {
      const point = held.find(entry => entry.id === id);
      expect(point, `finger ${id} is still held`).toBeTruthy();
      point!.x = x;
      point!.y = y;
      await send('touchMove', [...held]);
    },
    async lift(id) {
      const index = held.findIndex(point => point.id === id);
      expect(index, `finger ${id} is still held`).toBeGreaterThanOrEqual(0);
      const [point] = held.splice(index, 1);
      await send('touchEnd', [point!]);
    },
    async liftAll() {
      await send('touchEnd', [...held]);
      held.length = 0;
    },
  };
}

/** First fully visible non-leg macro the finger can really hit, with its centre point. */function visibleTechnique(page: Page): Promise<{ name: string; x: number; y: number } | null> {
  return page.evaluate(() => {
    const list = document.querySelector('.versus-fight .technique-controls');
    if (!list) return null;
    const box = list.getBoundingClientRect();
    for (const button of list.querySelectorAll<HTMLElement>('button[data-input]')) {
      if (button.hidden || ['leadKick', 'rearKick'].includes(button.dataset.input ?? '')) continue;
      const rect = button.getBoundingClientRect();
      if (rect.top < box.top || rect.bottom > box.bottom) continue;
      // The pinned legs overlay the scrolled rows: a visible macro must also be the hit target.
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      if (!hit || !button.contains(hit)) continue;
      return { name: button.dataset.input!, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }
    return null;
  });
}

/**
 * A centre point of a fully visible technique whose lift lands on an inert spot
 * of the open pause card. Chrome synthesizes the touch click from a fresh hit
 * test at the finger, so a lift over a card control would press that control
 * instead of ending the gesture (#464); the pause card covers the hidden panel,
 * so the point is sampled while the card is open.
 */
async function inertTechniquePoint(page: Page): Promise<{ name: string; x: number; y: number } | null> {
  return page.evaluate(() => {
    const list = document.querySelector('.versus-fight .technique-controls');
    if (!list) return null;
    const box = list.getBoundingClientRect();
    for (const button of list.querySelectorAll<HTMLElement>('button[data-input]')) {
      if (button.hidden) continue;
      const rect = button.getBoundingClientRect();
      if (rect.top < box.top || rect.bottom > box.bottom) continue;
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (!hit || button.contains(hit)) continue;
      if (hit.closest('button, a, input, select, textarea, summary, label, [role="button"]')) continue;
      return { name: button.dataset.input!, x, y };
    }
    return null;
  });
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

async function expectFrozenFight(page: Page): Promise<void> {
  await page.clock.runFor(200);
  const probe = await page.evaluateHandle(() => {
    const arena = document.querySelector<HTMLCanvasElement>('#arena')!;
    const context = arena.getContext('2d')!;
    const draw = context.drawImage;
    let draws = 0, writes = 0;
    context.drawImage = new Proxy(draw, {
      apply(target, receiver, args) {
        draws++;
        return Reflect.apply(target, receiver, args);
      },
    });
    const observer = new MutationObserver(records => { writes += records.length; });
    observer.observe(arena.closest('.versus-fight')!, { subtree: true, attributes: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      context.drawImage = draw;
      return { draws, writes };
    };
  });
  await page.clock.runFor(1000);
  expect(await probe.evaluate(read => read())).toEqual({ draws: 0, writes: 0 });
  await probe.dispose();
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

      // A held finger walks the seat. The Worker may land its spin before the
      // hold ends (#492) and its knockback can put the seat behind the start,
      // so sample forward progress while the finger is down instead of reading
      // the final position. Frames with a hit reaction are skipped so only the
      // walk counts, not the displacement of the hit itself.
      const beforeWalk = Number(await arena.getAttribute('data-player-x'));
      await finger.down(panel('right'));
      let walkedTo = beforeWalk;
      for (let elapsed = 0; elapsed < 600; elapsed += 20) {
        await page.clock.runFor(20);
        if (((await arena.getAttribute('data-player-reaction')) ?? '') === '') {
          walkedTo = Math.max(walkedTo, Number(await arena.getAttribute('data-player-x')));
        }
      }
      await expect(page.locator(panel('right'))).toHaveClass(/active/);
      await finger.up();
      await page.clock.runFor(50);
      expect(walkedTo, 'the held finger walks forward before any CPU hit').toBeGreaterThan(beforeWalk);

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
      await expectFrozenFight(page);
      await page.locator('#resume').tap();
      await waitFighting(page);
      await expect(page.locator('.versus-fight .touch-controls')).toBeVisible();

      // Two lost rounds reach the result board; the rematch keeps the touch seat.
      await spendFighting(page);
      await waitNextLaunch(page, '2');
      await waitFighting(page);
      const round = page.locator('.round-clock small');
      await expect(round).toHaveText('Раунд 2');
      await toResult(page);
      await expect(page.locator('#versus-result-score')).toHaveText('0 : 2');
      await expectFrozenFight(page);
      await expect(round).toHaveText('Раунд 2');
      await page.locator('#versus-rematch').tap();
      await expect(page.locator('#versus-score')).toHaveText('0–0');
      await expect(round).toHaveText('Раунд 1');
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

  test('touch CPU visit previews and selects the arena before both picks and launches the previewed location', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix on the desktop project');
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await openLobby(page, 'ru');
    await page.locator('#versus-mode-cpu').tap();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
    await expect(page.locator('.versus-select-stage')).toBeVisible();
    await expect(page.locator('.versus-select-dock')).toBeVisible();
    await expect(page.locator('#versus-arena-section')).toBeVisible();
    await expect(page.locator('#arena-start')).toBeDisabled();

    await page.locator('#versus-seat-p1').tap();
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'touch');
    await page.locator('#arena-option-precinct-office').tap();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
    await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
    await page.locator('#versus-ready-p1').tap();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    await page.locator('#versus-edit-p2').tap();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');

    // The touch seat can still preview/choose the arena while the CPU opponent edit is open.
    await page.locator('#arena-option-courtyard').tap();
    await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'courtyard');
    await page.locator('#versus-card-worker').tap();
    await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
    await expect(page.locator('#arena-start')).toBeEnabled();
    await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'courtyard');

    await page.locator('#arena-option-precinct-office').tap();
    await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
    await page.locator('#arena-start').tap();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
    await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'precinct-office');
    await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-worker');
    await expect(page.locator('#arena')).toHaveAttribute('data-arena', 'precinct-office');
    await expect(page.locator('.versus-fight')).toHaveAttribute('data-p1-device', 'touch');
    await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
    expect(errors).toEqual([]);
  });

  for (const size of [{ width: 360, height: 800 }, { width: 844, height: 390 }] as const) {
    test(`a swipe on the technique list scrolls it without attacking at ${size.width}x${size.height}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      test.setTimeout(180_000);
      await page.setViewportSize(size);
      await openTouchCpuMatch(page);
      const cdp = await page.context().newCDPSession(page);
      const finger = touchFinger(page, cdp);
      const list = page.locator('.versus-fight .technique-controls');
      expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready').toBe(true);

      // The macro list is the scrollable part of the panel.
      await expect(list).toBeVisible();
      const overflow = await list.evaluate(element => element.scrollHeight - element.clientHeight);
      expect(overflow, 'the list has room to scroll').toBeGreaterThan(20);
      await list.evaluate(element => { element.scrollTop = 0; });

      // A vertical swipe that starts on a visible technique scrolls the list, not the fighter (#462).
      const start = await visibleTechnique(page);
      expect(start, 'a technique macro is fully visible').not.toBeNull();
      await finger.downAt(start!.x, start!.y);
      for (let step = 1; step <= 8; step++) await finger.moveTo(start!.x, start!.y - step * 25);
      await finger.up();
      expect(await list.evaluate(element => element.scrollTop), 'the swipe scrolls the list').toBeGreaterThanOrEqual(Math.min(40, Math.ceil(overflow / 2)));
      let fired = false;
      for (let tick = 0; tick < 40 && !fired; tick++) {
        await page.clock.runFor(20);
        fired = await activeMove(page) !== '';
      }
      expect(fired, 'the scrolled swipe queues zero attacks').toBe(false);

      // A clean tap after the scroll settles commits exactly one intended move.
      expect(await runUntil(page, 2500, () => idle(page)), 'the fighter recovers before the tap').toBe(true);
      const target = await visibleTechnique(page);
      expect(target, 'a technique macro is still visible').not.toBeNull();
      await finger.downAt(target!.x, target!.y);
      await finger.up();
      const struck = await runUntil(page, 2500, async () => await activeMove(page) === target!.name);
      expect(struck, `the tap queues ${target!.name}`).toBe(true);
      expect(await runUntil(page, 2500, () => idle(page)), 'the move recovers').toBe(true);
      let second = false;
      for (let tick = 0; tick < 75 && !second; tick++) {
        await page.clock.runFor(20);
        second = await activeMove(page) !== '';
      }
      expect(second, 'the gesture queued exactly one move').toBe(false);
    });
  }

  for (const size of [{ width: 360, height: 800 }, { width: 844, height: 390 }] as const) {
    test(`Down + Front Leg lifted in every order keeps the crouching kick at ${size.width}x${size.height} (#471)`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      test.setTimeout(300_000);
      await page.setViewportSize(size);
      await openTouchCpuMatch(page);
      const arena = page.locator('#arena');
      const cdp = await page.context().newCDPSession(page);
      const fingers = touchFingers(page, cdp);
      const down = panel('down'), leg = panel('leadKick');

      // Both chord buttons are really hittable at this size.
      await expect(page.locator(down)).toBeVisible();
      await expect(page.locator(leg)).toBeVisible();
      await expectReachable(page, down);
      await expectReachable(page, leg);

      const gap = async (): Promise<number> =>
        Math.abs(Number(await arena.getAttribute('data-player-x')) - Number(await arena.getAttribute('data-worker-x')));

      // The CPU closes in while the round clock runs, and a strike eaten by a
      // reaction is the round's doing, not the panel's: walk out of reach so
      // every chord resolves while the round is calm.
      const calm = async (): Promise<void> => {
        let previous = Number(await arena.getAttribute('data-player-x'));
        for (let attempt = 0; attempt < 30 && await gap() < 340; attempt++) {
          const playerX = Number(await arena.getAttribute('data-player-x'));
          const workerX = Number(await arena.getAttribute('data-worker-x'));
          await fingers.press(playerX < workerX ? panel('left') : panel('right'));
          await page.clock.runFor(140);
          await fingers.liftAll();
          const moved = Number(await arena.getAttribute('data-player-x'));
          if (Math.abs(moved - previous) < 1) break; // cornered: fight with the gap there is
          previous = moved;
        }
        expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is free').toBe(true);
      };

      // One clean gesture lands exactly one move of the intended kind. A CPU
      // strike that swallows the press is a disrupted attempt: repeat the same
      // chord from a calm gap instead of asserting against the noise.
      const lands = async (label: string, kind: string, gesture: () => Promise<void>): Promise<void> => {
        for (let attempt = 0; attempt < 3; attempt++) {
          await calm();
          await gesture();
          const struck = await runUntil(page, 1500, async () => (await arena.getAttribute('data-player-action')) === kind);
          if (!struck) continue;
          expect(await runUntil(page, 2500, () => idle(page)), `${label} recovers`).toBe(true);
          let second = false;
          for (let tick = 0; tick < 75 && !second; tick++) {
            await page.clock.runFor(20);
            second = (await arena.getAttribute('data-player-action')) !== '';
          }
          expect(second, `${label} queues exactly one move`).toBe(false);
          return;
        }
        throw new Error(`${label} never landed ${kind}`);
      };

      // The report's order: Down releases first and the deferred Front Leg tap
      // commits after it — the chord captured at its press must still decide.
      await lands('the Down-first chord', 'crouchKick', async () => {
        await fingers.press(down, leg);
        await expect(page.locator(down)).toHaveClass(/active/);
        await expect(page.locator(leg)).toHaveClass(/active/);
        await page.clock.runFor(64);
        await fingers.lift(1);
        await fingers.lift(2);
      });

      // The mirror: Front Leg releases first while Down is still held.
      await lands('the leg-first chord', 'crouchKick', async () => {
        await fingers.press(down, leg);
        await page.clock.runFor(64);
        await fingers.lift(2);
        await fingers.lift(1);
      });

      // Both fingers lifted together are one chord, not two events.
      await lands('the together chord', 'crouchKick', async () => {
        await fingers.press(down, leg);
        await page.clock.runFor(64);
        await fingers.liftAll();
      });

      // The plain Front Leg tap from neutral is still the standing kick.
      await lands('the neutral leg tap', 'leadKick', async () => {
        await fingers.press(leg);
        await fingers.liftAll();
      });
    });
  }

  test('one Forward hold plus a Front Leg tap strikes one kick at 844x390 (#477)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 844, height: 390 });
    await pinRoundSeed(page);
    await openTouchCpuMatch(page);
    const arena = page.locator('#arena');
    const cdp = await page.context().newCDPSession(page);
    const fingers = touchFingers(page, cdp);
    const forward = panel('right'), leg = panel('leadKick');
    await expect(page.locator(forward)).toBeVisible();
    await expect(page.locator(leg)).toBeVisible();
    await expectReachable(page, forward);
    await expectReachable(page, leg);

    const gap = async (): Promise<number> =>
      Math.abs(Number(await arena.getAttribute('data-player-x')) - Number(await arena.getAttribute('data-worker-x')));

    // The CPU closes fast and its lunges eat a resolving press: walk out to a
    // wide gap and wait until both fighters are idle, so every gesture starts
    // and resolves while the round is calm (the gesture itself walks Forward,
    // so the margin has to absorb that approach too).
    const calm = async (): Promise<void> => {
      let previous = Number(await arena.getAttribute('data-player-x'));
      for (let attempt = 0; attempt < 30 && await gap() < 480; attempt++) {
        const playerX = Number(await arena.getAttribute('data-player-x'));
        const workerX = Number(await arena.getAttribute('data-worker-x'));
        await fingers.press(playerX < workerX ? panel('left') : panel('right'));
        await page.clock.runFor(140);
        await fingers.liftAll();
        const moved = Number(await arena.getAttribute('data-player-x'));
        if (Math.abs(moved - previous) < 1) break; // cornered: fight with the gap there is
        previous = moved;
      }
      expect(await runUntil(page, 3000, async () =>
        ((await arena.getAttribute('data-worker-action')) ?? '') === '' &&
        ((await arena.getAttribute('data-worker-reaction')) ?? '') === ''), 'the CPU is between attacks').toBe(true);
      expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is free').toBe(true);
    };

    const lands = async (label: string, kind: string, gesture: () => Promise<void>): Promise<void> => {
      for (let attempt = 0; attempt < 3; attempt++) {
        await calm();
        await gesture();
        const struck = await runUntil(page, 1500, async () => (await arena.getAttribute('data-player-action')) === kind);
        if (!struck) continue;
        expect(await runUntil(page, 2500, () => idle(page)), `${label} recovers`).toBe(true);
        let second = false;
        for (let tick = 0; tick < 75 && !second; tick++) {
          await page.clock.runFor(20);
          second = (await arena.getAttribute('data-player-action')) !== '';
        }
        expect(second, `${label} queues exactly one ${kind}`).toBe(false);
        return;
      }
      throw new Error(`${label} never landed ${kind}`);
    };

    // The reported gesture: hold Right once, tap the deferred Front Leg, then
    // lift Right first — the fight consumes that release before the tap commits.
    // One Forward edge was counted, so the standing kick must come out (#477).
    await lands('the held Forward chord', 'leadKick', async () => {
      await fingers.press(forward, leg);
      await page.clock.runFor(64);
      await fingers.lift(1);
      await page.clock.runFor(64);
      await fingers.lift(2);
    });

    // Two genuine Forward presses inside the direction window still count two
    // edges: Front Leg then resolves Double Piston as before (#477).
    await lands('the double Forward chord', 'doublePiston', async () => {
      await fingers.press(forward);
      await page.clock.runFor(80);
      await fingers.lift(1);
      await page.clock.runFor(80);
      await fingers.press(forward, leg);
      await page.clock.runFor(40);
      await fingers.liftAll();
    });
  });

  for (const size of [{ width: 844, height: 390 }, { width: 360, height: 800 }] as const) {
    test(`a second-finger tap on the pause chip pauses while a combat finger holds at ${size.width}x${size.height} (#482)`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      test.setTimeout(300_000);
      await page.setViewportSize(size);
      await openTouchCpuMatch(page);
      const arena = page.locator('#arena');
      const cdp = await page.context().newCDPSession(page);
      const fingers = touchFingers(page, cdp);
      expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready').toBe(true);
      const chipBox = await page.locator('#pause').boundingBox();
      expect(chipBox, '#pause has a box').not.toBeNull();
      const centre = { x: chipBox!.x + chipBox!.width / 2, y: chipBox!.y + chipBox!.height / 2 };

      // The issue route: one finger holds Block and the chip receives the
      // second finger's pointerdown and pointerup with no click — Chrome
      // suppresses the click of a multi-touch gesture (#482). The synthetic
      // pointer pair is that delivery: no click event follows the lift.
      await fingers.press(panel('block'));
      const raised = await runUntil(page, 400, async () => (await arena.getAttribute('data-player-blocking')) === 'true');
      expect(raised, 'the block finger raises the guard').toBe(true);
      await page.locator('#pause').dispatchEvent('pointerdown', { pointerId: 101, pointerType: 'touch', isPrimary: false, button: 0, buttons: 1, clientX: centre.x, clientY: centre.y });
      await page.locator('#pause').dispatchEvent('pointerup', { pointerId: 101, pointerType: 'touch', isPrimary: false, button: 0, buttons: 0, clientX: centre.x, clientY: centre.y });
      await page.clock.runFor(200);
      await expect(page.locator('#pause-card')).toBeVisible();
      await expect(arena).toHaveAttribute('data-phase', 'paused');
      // The pause itself drops the frozen guard; the finger is what keeps the
      // gate closed, so the notice asks for a release.
      await expect(page.locator('#versus-notice')).toBeVisible();
      await expect(page.locator('#versus-notice')).toContainText('Отпустите');
      await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'true');
      await page.clock.runFor(200);
      await expect(arena, 'the round stays paused, toggled exactly once').toHaveAttribute('data-phase', 'paused');

      // The combat finger's lift is consumed: the card keeps its panel, the
      // gate opens, and a fresh Resume tap returns to fighting without Block.
      await fingers.lift(1);
      await page.clock.runFor(200);
      await expect(page.locator('#pause-card')).toBeVisible();
      await expect(page.locator('#pause-card')).toHaveAttribute('data-panel', 'menu');
      await expect(arena).toHaveAttribute('data-phase', 'paused');
      await expect(page.locator('#versus-notice')).toBeHidden();
      await page.locator('#resume').tap();
      await waitFighting(page);
      await page.clock.runFor(300);
      expect(await arena.getAttribute('data-player-blocking'), 'the released block does not replay after the resume').toBe('false');

      // A drag off the chip and a cancelled gesture leave the round fighting.
      const arenaBox = await page.locator('#arena').boundingBox();
      expect(arenaBox, '#arena has a box').not.toBeNull();
      const finger = touchFinger(page, cdp);
      await finger.downAt(centre.x, centre.y);
      await finger.moveTo(arenaBox!.x + arenaBox!.width / 2, arenaBox!.y + arenaBox!.height / 2);
      await finger.up();
      await page.clock.runFor(200);
      await expect(arena, 'the drag off the chip does not pause').toHaveAttribute('data-phase', 'fighting');
      await finger.downAt(centre.x, centre.y);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      await page.clock.runFor(200);
      await expect(arena, 'the cancelled gesture does not pause').toHaveAttribute('data-phase', 'fighting');

      // The same tap through the real two-finger pipeline also pauses once:
      // a second chip finger taps while Block holds, and only that finger lifts.
      expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready again').toBe(true);
      await fingers.press(panel('block'));
      const held = await runUntil(page, 400, async () => (await arena.getAttribute('data-player-blocking')) === 'true');
      expect(held, 'the block finger raises the guard again').toBe(true);
      await fingers.press('#pause');
      await page.clock.runFor(64);
      await fingers.lift(2);
      await page.clock.runFor(200);
      await expect(page.locator('#pause-card')).toBeVisible();
      await expect(arena).toHaveAttribute('data-phase', 'paused');
      await page.clock.runFor(200);
      await expect(arena, 'the real tap also toggles exactly once').toHaveAttribute('data-phase', 'paused');
      await fingers.lift(1);
      await page.clock.runFor(200);
      await expect(arena).toHaveAttribute('data-phase', 'paused');
      await page.locator('#resume').tap();
      await waitFighting(page);

      // Two chip fingers are one gesture: nothing fires until the last lifts,
      // and then the chip pauses exactly once.
      await fingers.press('#pause', '#pause');
      await page.clock.runFor(64);
      await fingers.lift(1);
      await page.clock.runFor(200);
      await expect(arena, 'the first chip lift alone pauses nothing').toHaveAttribute('data-phase', 'fighting');
      await fingers.lift(2);
      await page.clock.runFor(200);
      await expect(page.locator('#pause-card')).toBeVisible();
      await expect(arena).toHaveAttribute('data-phase', 'paused');
      await page.locator('#resume').tap();
      await waitFighting(page);

      // The ordinary paths keep working: keyboard, mouse and the one-finger tap.
      await page.keyboard.press('Escape');
      await expect(page.locator('#pause-card')).toBeVisible();
      await page.keyboard.press('Escape');
      await waitFighting(page);
      await page.mouse.click(centre.x, centre.y);
      await expect(page.locator('#pause-card')).toBeVisible();
      await page.locator('#resume').tap();
      await waitFighting(page);
      await page.locator('#pause').tap();
      await expect(page.locator('#pause-card')).toBeVisible();
      await page.clock.runFor(200);
      await expect(arena, 'the one-finger tap pauses once').toHaveAttribute('data-phase', 'paused');
      await page.locator('#resume').tap();
      await waitFighting(page);
    });
  }

  for (const size of [{ width: 844, height: 390 }, { width: 360, height: 800 }] as const) {
    test(`a pause tap released just outside the chip leaves the round fighting at ${size.width}x${size.height} (#493)`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      test.setTimeout(240_000);
      await page.setViewportSize(size);
      await openTouchCpuMatch(page);
      const arena = page.locator('#arena');
      const cdp = await page.context().newCDPSession(page);
      const fingers = touchFingers(page, cdp);
      expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready').toBe(true);
      const chipBox = await page.locator('#pause').boundingBox();
      expect(chipBox, '#pause has a box').not.toBeNull();
      const y = chipBox!.y + chipBox!.height / 2;
      const inside = { x: chipBox!.x + 2, y };
      const outside = { x: chipBox!.x - 3, y };
      expect(Math.hypot(outside.x - inside.x, outside.y - inside.y), 'the slide stays under the 10 px tap slop').toBeLessThanOrEqual(10);
      const hits = await page.evaluate(({ inside, outside }) => {
        const chip = document.querySelector('#pause')!;
        return {
          inside: chip.contains(document.elementFromPoint(inside.x, inside.y)),
          outside: chip.contains(document.elementFromPoint(outside.x, outside.y)),
        };
      }, { inside, outside });
      expect(hits.inside, 'the press lands on the chip').toBe(true);
      expect(hits.outside, 'the lift lands outside the chip').toBe(false);

      // The issue route: press 2 CSS px inside the chip's left edge, slide 5 px
      // and lift just outside. Implicit capture still delivers the lift to the
      // chip, so the travel alone used to pause the round.
      const finger = touchFinger(page, cdp);
      await finger.downAt(inside.x, inside.y);
      await finger.moveTo(outside.x, outside.y);
      await finger.up();
      await page.clock.runFor(200);
      await expect(arena, 'the sub-threshold lift outside the chip does not pause').toHaveAttribute('data-phase', 'fighting');
      await expect(page.locator('#pause-card')).toBeHidden();

      // The rejected gesture leaves no armed action: a fresh tap pauses once.
      await page.locator('#pause').tap();
      await expect(page.locator('#pause-card')).toBeVisible();
      await expect(arena).toHaveAttribute('data-phase', 'paused');
      await page.clock.runFor(200);
      await expect(arena, 'the fresh tap toggles exactly once').toHaveAttribute('data-phase', 'paused');
      await page.locator('#resume').tap();
      await waitFighting(page);

      // A longer drag off the chip leaves the round fighting too.
      await finger.downAt(chipBox!.x + chipBox!.width / 2, y);
      const arenaBox = await page.locator('#arena').boundingBox();
      expect(arenaBox, '#arena has a box').not.toBeNull();
      await finger.moveTo(arenaBox!.x + arenaBox!.width / 2, arenaBox!.y + arenaBox!.height / 2);
      await finger.up();
      await page.clock.runFor(200);
      await expect(arena, 'the drag off the chip does not pause').toHaveAttribute('data-phase', 'fighting');

      // A cancelled gesture activates nothing even though it started on the chip.
      await finger.downAt(inside.x, inside.y);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      await page.clock.runFor(200);
      await expect(arena, 'the cancelled gesture does not pause').toHaveAttribute('data-phase', 'fighting');

      // A second-finger tap inside the chip still pauses once and keeps the
      // release gate while the combat finger holds.
      expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready again').toBe(true);
      await fingers.press(panel('block'));
      const held = await runUntil(page, 400, async () => (await arena.getAttribute('data-player-blocking')) === 'true');
      expect(held, 'the block finger raises the guard').toBe(true);
      await fingers.press('#pause');
      await page.clock.runFor(64);
      await fingers.lift(2);
      await page.clock.runFor(200);
      await expect(page.locator('#pause-card')).toBeVisible();
      await expect(arena).toHaveAttribute('data-phase', 'paused');
      await expect(page.locator('#versus-notice')).toBeVisible();
      await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'true');
      await page.clock.runFor(200);
      await expect(arena, 'the inside second-finger tap toggles exactly once').toHaveAttribute('data-phase', 'paused');
      await fingers.lift(1);
      await page.clock.runFor(200);
      await expect(page.locator('#versus-notice')).toBeHidden();
      await page.locator('#resume').tap();
      await waitFighting(page);
    });
  }

  for (const size of [{ width: 844, height: 390 }, { width: 360, height: 800 }] as const) {
    test(`a pause drag that returns over the chip leaves the round fighting at ${size.width}x${size.height} (#499)`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      test.setTimeout(240_000);
      await page.setViewportSize(size);
      await openTouchCpuMatch(page);
      const arena = page.locator('#arena');
      const cdp = await page.context().newCDPSession(page);
      const fingers = touchFingers(page, cdp);
      expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready').toBe(true);
      const chipBox = await page.locator('#pause').boundingBox();
      expect(chipBox, '#pause has a box').not.toBeNull();
      const centre = { x: chipBox!.x + chipBox!.width / 2, y: chipBox!.y + chipBox!.height / 2 };
      const away = { x: centre.x - 58, y: centre.y };
      const hits = await page.evaluate(({ centre, away }) => {
        const chip = document.querySelector('#pause')!;
        return {
          centre: chip.contains(document.elementFromPoint(centre.x, centre.y)),
          away: chip.contains(document.elementFromPoint(away.x, away.y)),
        };
      }, { centre, away });
      expect(hits.centre, 'the press lands on the chip').toBe(true);
      expect(hits.away, 'the drag leaves the chip').toBe(false);
      expect(Math.hypot(away.x - centre.x, away.y - centre.y), 'the drag passes the shared tap slop').toBeGreaterThan(10);

      // The reported route with Block held: the second finger presses the chip,
      // travels 58 CSS px left, returns to the press point and lifts. Both
      // endpoints sit inside the tap slop, so the handler used to pause.
      await fingers.press(panel('block'));
      const raised = await runUntil(page, 400, async () => (await arena.getAttribute('data-player-blocking')) === 'true');
      expect(raised, 'the block finger raises the guard').toBe(true);
      await fingers.press('#pause');
      await page.clock.runFor(64);
      await fingers.move(2, away.x, away.y);
      await page.clock.runFor(64);
      await fingers.move(2, centre.x, centre.y);
      await page.clock.runFor(64);
      await fingers.lift(2);
      await page.clock.runFor(200);
      await expect(arena, 'the returning drag does not pause').toHaveAttribute('data-phase', 'fighting');
      await expect(page.locator('#pause-card')).toBeHidden();
      await expect(arena, 'Block stays held through the rejected gesture').toHaveAttribute('data-player-blocking', 'true');
      await fingers.lift(1);
      await page.clock.runFor(200);

      // The same drag with one finger: the lift lands on the chip, but the
      // gesture crossed the slop, so it is no tap.
      const finger = touchFinger(page, cdp);
      await finger.downAt(centre.x, centre.y);
      await finger.moveTo(away.x, away.y);
      await finger.moveTo(centre.x, centre.y);
      await finger.up();
      await page.clock.runFor(300);
      await expect(arena, 'the one-finger returning drag does not pause').toHaveAttribute('data-phase', 'fighting');
      await expect(page.locator('#pause-card')).toBeHidden();

      // A chosen pointer id proves the follow-up click stays suppressed: the
      // same drag cancels the gesture, and the click after the lift must not
      // reach the chip even though the lift returned over it.
      const dispatch = (type: string, extra: Record<string, number>) =>
        page.locator('#pause').dispatchEvent(type, { pointerId: 209, pointerType: 'touch', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, clientX: centre.x, clientY: centre.y, ...extra });
      await dispatch('pointerdown', {});
      await dispatch('pointermove', { clientX: away.x, clientY: away.y });
      await dispatch('pointermove', {});
      await dispatch('pointerup', {});
      await page.evaluate(({ x, y }) => {
        document.querySelector('#pause')!.dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, pointerId: 209, pointerType: 'touch', clientX: x, clientY: y }));
      }, centre);
      await page.clock.runFor(200);
      await expect(arena, 'the gated follow-up click does not pause').toHaveAttribute('data-phase', 'fighting');
      await expect(page.locator('#pause-card')).toBeHidden();

      // A fresh inside tap still pauses once; Continue stays gated until the
      // combat finger lifts, and the ordinary paths keep working.
      await fingers.press(panel('block'));
      const held = await runUntil(page, 400, async () => (await arena.getAttribute('data-player-blocking')) === 'true');
      expect(held, 'the block finger raises the guard again').toBe(true);
      await fingers.press('#pause');
      await page.clock.runFor(64);
      await fingers.lift(2);
      await page.clock.runFor(200);
      await expect(page.locator('#pause-card')).toBeVisible();
      await expect(arena).toHaveAttribute('data-phase', 'paused');
      await expect(page.locator('#versus-notice')).toBeVisible();
      await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'true');
      await page.clock.runFor(200);
      await expect(arena, 'the fresh tap toggles exactly once').toHaveAttribute('data-phase', 'paused');
      await fingers.lift(1);
      await page.clock.runFor(200);
      await expect(page.locator('#versus-notice')).toBeHidden();
      await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'false');
      await page.locator('#resume').tap();
      await waitFighting(page);

      await page.keyboard.press('Escape');
      await expect(page.locator('#pause-card')).toBeVisible();
      await page.keyboard.press('Escape');
      await waitFighting(page);
      await page.mouse.click(centre.x, centre.y);
      await expect(page.locator('#pause-card')).toBeVisible();
      await page.locator('#resume').tap();
      await waitFighting(page);
      await page.locator('#pause').tap();
      await expect(page.locator('#pause-card')).toBeVisible();
      await page.clock.runFor(200);
      await expect(arena, 'the one-finger tap pauses once').toHaveAttribute('data-phase', 'paused');
    });
  }

  test('a cancelled pointer frees held movement and block and drops the pending technique', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 360, height: 800 });
    await openTouchCpuMatch(page);
    const arena = page.locator('#arena');
    const technique = panel('crouchKick');
    await expect(page.locator(technique)).toBeVisible();
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready').toBe(true);

    // Held movement records at pointerdown and a cancelled pointer frees it.
    // The walk goes toward the CPU, so any knockback moves x the other way:
    // the freeze check only has to rule out more walking.
    const before = Number(await arena.getAttribute('data-player-x'));
    await page.locator(panel('right')).dispatchEvent('pointerdown', pointer(31));
    await page.clock.runFor(150);
    expect(Number(await arena.getAttribute('data-player-x')), 'the held direction walks at once').toBeGreaterThan(before);
    await page.locator(panel('right')).dispatchEvent('pointercancel', pointer(31));
    await page.clock.runFor(150);
    const stopped = Number(await arena.getAttribute('data-player-x'));
    await page.clock.runFor(300);
    expect(Number(await arena.getAttribute('data-player-x')), 'the cancelled pointer stops the walk').toBeLessThanOrEqual(stopped);

    // Same contract for the held block: the guard only rises when the fighter is free.
    expect(await runUntil(page, 2500, async () => (await arena.getAttribute('data-player-reaction')) === ''), 'the fighter is free').toBe(true);
    await page.locator(panel('block')).dispatchEvent('pointerdown', pointer(32));
    await page.clock.runFor(200);
    await expect(arena).toHaveAttribute('data-player-blocking', 'true');
    await page.locator(panel('block')).dispatchEvent('pointercancel', pointer(32));
    await page.clock.runFor(200);
    await expect(arena).toHaveAttribute('data-player-blocking', 'false');

    // A technique press stays pending: pointerdown alone queues nothing (#462).
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is idle again').toBe(true);
    await page.locator(technique).dispatchEvent('pointerdown', pointer(33));
    await page.clock.runFor(300);
    expect(await arena.getAttribute('data-player-action'), 'the pending technique does not strike on pointerdown').toBe('');
    await page.locator(technique).dispatchEvent('pointercancel', pointer(33));
    await page.clock.runFor(600);
    expect(await arena.getAttribute('data-player-action'), 'the cancelled technique never fires').toBe('');

    // A drag past the tap slop is a scroll, even when the finger lifts cleanly.
    await page.locator(technique).dispatchEvent('pointerdown', pointer(34));
    await page.locator(technique).dispatchEvent('pointermove', { ...pointer(34), clientX: 100, clientY: 500 });
    await page.locator(technique).dispatchEvent('pointermove', { ...pointer(34), clientX: 100, clientY: 430 });
    await page.locator(technique).dispatchEvent('pointerup', pointer(34));
    await page.clock.runFor(600);
    expect(await arena.getAttribute('data-player-action'), 'the scrolled-away lift does not strike').toBe('');

    // The clean tap still commits: exactly crouchKick, once.
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready for the tap').toBe(true);
    await page.locator(technique).dispatchEvent('pointerdown', pointer(35));
    await page.locator(technique).dispatchEvent('pointerup', pointer(35));
    const struck = await runUntil(page, 2500, async () => (await arena.getAttribute('data-player-action')) === 'crouchKick');
    expect(struck, 'the clean tap queues crouchKick').toBe(true);
    expect(await runUntil(page, 2500, () => idle(page)), 'the move recovers').toBe(true);
    let second = false;
    for (let tick = 0; tick < 75 && !second; tick++) {
      await page.clock.runFor(20);
      second = (await arena.getAttribute('data-player-action')) !== '';
    }
    expect(second, 'the tap queued exactly one move').toBe(false);
  });

  test('a finger held across pause keeps the round paused until it lifts (#464)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 360, height: 800 });
    await openTouchCpuMatch(page);
    const arena = page.locator('#arena');
    const cdp = await page.context().newCDPSession(page);
    const finger = touchFinger(page, cdp);
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready').toBe(true);

    // The issue route: a held movement finger, Escape, then a mouse click on Resume.
    const beforeWalk = Number(await arena.getAttribute('data-player-x'));
    await finger.down(panel('right'));
    await page.clock.runFor(200);
    expect(Number(await arena.getAttribute('data-player-x')), 'the held finger walks').toBeGreaterThan(beforeWalk);
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    await page.clock.runFor(100);

    // The held pointer keeps the release gate closed: the notice asks for a
    // release, Resume announces disabled, and a physical mouse click on it
    // (the issue route) is refused by the host.
    await expect(page.locator('#versus-notice')).toBeVisible();
    await expect(page.locator('#versus-notice')).toContainText('Отпустите');
    await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'true');
    const resumeBox = await page.locator('#resume').boundingBox();
    expect(resumeBox, '#resume has a box').not.toBeNull();
    await page.mouse.click(resumeBox!.x + resumeBox!.width / 2, resumeBox!.y + resumeBox!.height / 2);
    await page.clock.runFor(400);
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(arena).toHaveAttribute('data-phase', 'paused');

    // Lifting the finger opens the gate and the fresh resume succeeds. The
    // finger slides onto the notice first: the card covers the hidden panel,
    // and the touch's synthesized click lands on nothing clickable.
    await liftOnNotice(page, finger);
    await page.clock.runFor(100);
    await expect(page.locator('#versus-notice')).toBeHidden();
    await page.locator('#resume').tap();
    await waitFighting(page);

    // Same contract for the held block: the gate refuses the mouse resume until
    // the finger lifts off the captured button.
    expect(await runUntil(page, 2500, async () => (await arena.getAttribute('data-player-blocking')) === 'false'), 'the guard is down').toBe(true);
    await finger.down(panel('block'));
    const raised = await runUntil(page, 400, async () => (await arena.getAttribute('data-player-blocking')) === 'true');
    expect(raised, 'the block finger raises the guard').toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'true');
    const blockedBox = await page.locator('#resume').boundingBox();
    expect(blockedBox, '#resume has a box').not.toBeNull();
    await page.mouse.click(blockedBox!.x + blockedBox!.width / 2, blockedBox!.y + blockedBox!.height / 2);
    await page.clock.runFor(400);
    await expect(page.locator('#pause-card')).toBeVisible();
    await liftOnNotice(page, finger);
    await page.clock.runFor(100);
    await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'false');
    await page.locator('#resume').tap();
    await waitFighting(page);

    // The suspended holds replay nothing after the resume, and a fresh press acts.
    await page.clock.runFor(300);
    expect(await arena.getAttribute('data-player-blocking'), 'the held block does not replay after the resume').toBe('false');
    await finger.down(panel('block'));
    const fresh = await runUntil(page, 400, async () => (await arena.getAttribute('data-player-blocking')) === 'true');
    await finger.up();
    expect(fresh, 'a fresh touch block works after the resume').toBe(true);
  });

  test('a technique held across pause never strikes in the resumed round (#472)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 360, height: 800 });
    await openTouchCpuMatch(page);
    const arena = page.locator('#arena');
    const cdp = await page.context().newCDPSession(page);
    const finger = touchFinger(page, cdp);
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready').toBe(true);

    // Sample the open card once: the held technique must lift on an inert spot
    // of it, or Chrome's synthesized click would press a card control (#464).
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    const held = await inertTechniquePoint(page);
    expect(held, 'a technique lifts on an inert spot of the pause card').not.toBeNull();
    await page.locator('#resume').tap();
    await waitFighting(page);
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready again').toBe(true);
    // The same point is the technique's own button while the panel draws.
    const reachable = await page.evaluate(({ x, y }) => {
      const hit = document.elementFromPoint(x, y);
      const button = hit?.closest<HTMLElement>('button[data-input]');
      return button?.dataset.input ?? null;
    }, held!);
    expect(reachable, 'the sampled point hits its technique while fighting').toBe(held!.name);

    // The issue route: a finger holds the technique, Escape pauses, and a mouse
    // click tries to resume before the finger lifts.
    await finger.downAt(held!.x, held!.y);
    await page.clock.runFor(200);
    expect(await arena.getAttribute('data-player-action'), 'the held technique strikes nothing').toBe('');
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    await page.clock.runFor(100);
    await expect(page.locator('#versus-notice')).toBeVisible();
    await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'true');
    const resumeBox = await page.locator('#resume').boundingBox();
    expect(resumeBox, '#resume has a box').not.toBeNull();
    await page.mouse.click(resumeBox!.x + resumeBox!.width / 2, resumeBox!.y + resumeBox!.height / 2);
    await page.clock.runFor(400);
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(arena).toHaveAttribute('data-phase', 'paused');

    // The finger lifts in place, without a scroll: the pause dropped the
    // pending technique, so the resumed round replays nothing.
    await finger.up();
    await page.clock.runFor(100);
    await expect(page.locator('#versus-notice')).toBeHidden();
    await page.locator('#resume').tap();
    await waitFighting(page);
    let fired = false;
    for (let tick = 0; tick < 75 && !fired; tick++) {
      await page.clock.runFor(20);
      fired = await activeMove(page) !== '';
    }
    expect(fired, 'the release from the paused round queues no attack').toBe(false);

    // A fresh tap after the resume performs exactly one intended move.
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready for a fresh tap').toBe(true);
    await finger.downAt(held!.x, held!.y);
    await finger.up();
    const struck = await runUntil(page, 2500, async () => await activeMove(page) === held!.name);
    expect(struck, `the fresh tap queues ${held!.name}`).toBe(true);
    expect(await runUntil(page, 2500, () => idle(page)), 'the move recovers').toBe(true);
    let second = false;
    for (let tick = 0; tick < 75 && !second; tick++) {
      await page.clock.runFor(20);
      second = await activeMove(page) !== '';
    }
    expect(second, 'the fresh tap queued exactly one move').toBe(false);

    // A cancelled pointer frees the gate the same way and queues nothing.
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready for the cancel').toBe(true);
    await finger.downAt(held!.x, held!.y);
    await page.clock.runFor(200);
    expect(await arena.getAttribute('data-player-action'), 'the held technique strikes nothing').toBe('');
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    await page.clock.runFor(100);
    await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'true');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await page.clock.runFor(100);
    await expect(page.locator('#versus-notice')).toBeHidden();
    await page.locator('#resume').tap();
    await waitFighting(page);
    let cancelled = false;
    for (let tick = 0; tick < 75 && !cancelled; tick++) {
      await page.clock.runFor(20);
      cancelled = (await arena.getAttribute('data-player-action')) !== '';
    }
    expect(cancelled, 'the cancelled technique queues no attack').toBe(false);
  });

  test('a held combat touch lifting in place cannot act on the pause card at 844x390 (#476)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 844, height: 390 });
    await openTouchCpuMatch(page);
    const arena = page.locator('#arena');
    const cdp = await page.context().newCDPSession(page);
    const finger = touchFinger(page, cdp);

    // Sample the open card once to find the issue's overlap: a point inside the
    // Dodge button that the pause card turns into its Resume button.
    await page.locator('#pause').tap();
    await expect(page.locator('#pause-card')).toBeVisible();
    const overlap = await pauseOverlap(page, 'dodge', '#resume');
    await page.locator('#resume').tap();
    await waitFighting(page);
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready').toBe(true);

    // The issue route: hold Dodge over the future Resume spot, press Escape,
    // verify the resume is blocked, then lift in place.
    await finger.downAt(overlap.x, overlap.y);
    await page.clock.runFor(150);
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    await page.clock.runFor(100);
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id ?? '', overlap);
    expect(hit, 'the held point is the Resume button under the open card').toBe('resume');
    await expect(page.locator('#resume')).toHaveAttribute('aria-disabled', 'true');

    // The lift releases the gate but its synthesized click must consume itself:
    // the round stays paused on the same panel.
    await finger.up();
    await page.clock.runFor(200);
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(arena).toHaveAttribute('data-phase', 'paused');
    await expect(page.locator('#pause-card')).toHaveAttribute('data-panel', 'menu');

    // The release opened the gate, and a fresh Resume tap acts.
    await expect(page.locator('#versus-notice')).toBeHidden();
    await page.locator('#resume').tap();
    await waitFighting(page);
    await page.clock.runFor(300);
    expect(await arena.getAttribute('data-player-action'), 'the held dodge replays nothing after the resume').toBe('');
  });

  test('releases over the pause menu controls keep the panel and replay nothing at 320x800 (#476)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(240_000);
    // With two move rows reserved, Dodge overlaps the paused guide at 320px.
    await page.setViewportSize({ width: 320, height: 800 });
    await openTouchCpuMatch(page);
    const arena = page.locator('#arena');
    const cdp = await page.context().newCDPSession(page);
    const finger = touchFinger(page, cdp);
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready').toBe(true);
    const hitAt = (point: { x: number; y: number }): Promise<string> =>
      page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id ?? '', point);

    // A held movement finger pauses and releases over the devices toggle: the
    // menu keeps its panel and the walk replays nothing after the resume.
    const beforeWalk = Number(await arena.getAttribute('data-player-x'));
    await finger.down(panel('right'));
    await page.clock.runFor(200);
    expect(Number(await arena.getAttribute('data-player-x')), 'the held finger walks').toBeGreaterThan(beforeWalk);
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    await page.clock.runFor(100);
    const devices = await page.locator('#versus-devices-toggle').boundingBox();
    expect(devices, '#versus-devices-toggle has a box').not.toBeNull();
    const dodgePoint = await pauseOverlap(page, 'dodge', '#pause-guide');
    const held = await pauseOverlap(page, 'crouchSweep', '#versus-quit');
    await finger.moveTo(devices!.x + devices!.width / 2, devices!.y + devices!.height / 2);
    await finger.up();
    await page.clock.runFor(200);
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(page.locator('#pause-card')).toHaveAttribute('data-panel', 'menu');
    await expect(arena).toHaveAttribute('data-phase', 'paused');
    await expect(page.locator('#versus-notice')).toBeHidden();
    await page.locator('#resume').tap();
    await waitFighting(page);
    const afterResume = Number(await arena.getAttribute('data-player-x'));
    await page.clock.runFor(300);
    expect(Number(await arena.getAttribute('data-player-x')), 'the released walk replays nothing').toBeLessThanOrEqual(afterResume);

    // A dodge lifted in place must not open the move guide.
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready again').toBe(true);
    await finger.downAt(dodgePoint.x, dodgePoint.y);
    await page.clock.runFor(150);
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    await page.clock.runFor(100);
    expect(await hitAt(dodgePoint), 'the dodge spot is the guide under the card').toBe('pause-guide');
    await finger.up();
    await page.clock.runFor(200);
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(page.locator('#pause-card')).toHaveAttribute('data-panel', 'menu');
    await expect(arena).toHaveAttribute('data-phase', 'paused');
    await expect(page.locator('#versus-notice')).toBeHidden();
    await page.locator('#resume').tap();
    await waitFighting(page);

    // A pending technique lifted in place: the release point is the quit
    // button, and the click must neither leave the match nor replay an attack.
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready for the technique').toBe(true);
    await finger.downAt(held.x, held.y);
    await page.clock.runFor(150);
    expect(await arena.getAttribute('data-player-action'), 'the pending technique strikes nothing').toBe('');
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    await page.clock.runFor(100);
    expect(await hitAt(held), 'the technique spot is the quit button under the card').toBe('versus-quit');
    await finger.up();
    await page.clock.runFor(200);
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(page.locator('#pause-card')).toHaveAttribute('data-panel', 'menu');
    await expect(arena).toHaveAttribute('data-phase', 'paused');
    await expect(page.locator('#versus-notice')).toBeHidden();
    await page.locator('#resume').tap();
    await waitFighting(page);
    let fired = false;
    for (let tick = 0; tick < 75 && !fired; tick++) {
      await page.clock.runFor(20);
      fired = await activeMove(page) !== '';
    }
    expect(fired, 'the release over the quit button queues no attack').toBe(false);

    // A fresh tap of the same finger still performs exactly one intended move.
    expect(await runUntil(page, 2500, () => idle(page)), 'the fighter is ready for a fresh tap').toBe(true);
    await finger.downAt(held.x, held.y);
    await finger.up();
    const struck = await runUntil(page, 2500, async () => await activeMove(page) === held.name);
    expect(struck, `the fresh tap queues ${held.name}`).toBe(true);
    expect(await runUntil(page, 2500, () => idle(page)), 'the move recovers').toBe(true);
    let second = false;
    for (let tick = 0; tick < 75 && !second; tick++) {
      await page.clock.runFor(20);
      second = await activeMove(page) !== '';
    }
    expect(second, 'the fresh tap queued exactly one move').toBe(false);
  });

  test('Worker on P2 can tap Dash in either direction and reopen the guide after rotation', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport and touch input');
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 320, height: 568 });
    await openLobby(page, 'en');
    for (const id of ['versus-mode-cpu', 'versus-cpu-seat-toggle', 'versus-seat-p2', 'versus-card-worker',
      'versus-ready-p2', 'versus-edit-p1', 'versus-card-boxer']) await page.locator('#' + id).tap();
    await confirmArenaStep(page, { touch: true });
    await waitFighting(page);
    const arena = page.locator('#arena');
    const dash = page.locator(panel('dodge'));
    await expect(dash).toHaveText('DASH');
    await expect(dash).toHaveAttribute('aria-disabled', 'true');
    const finger = touchFinger(page, await page.context().newCDPSession(page));
    await finger.down(panel('left'));
    expect(await runUntil(page, 2000, async () => await dash.getAttribute('aria-disabled') === 'false')).toBe(true);
    await finger.up();
    await page.clock.runFor(32);
    for (const facing of [-1, 1]) {
      await expect(arena).toHaveAttribute('data-worker-facing', String(facing));
      await expectReachable(page, panel('dodge'));
      await dash.tap();
      await page.clock.runFor(48);
      await expect(arena).toHaveAttribute('data-worker-dash', /startup|travel/);
      await expect(dash).toHaveAttribute('aria-disabled', 'true');
      await page.clock.runFor(1100);
      await expect(arena).toHaveAttribute('data-worker-facing', String(-facing));
      await expect(dash).toHaveAttribute('aria-disabled', 'false');
    }
    await page.locator('#pause').tap();
    await page.locator('#pause-guide').tap();
    await page.setViewportSize({ width: 568, height: 320 });
    await expectFrozenFight(page);
    expect(await guideCommands(page)).toContain('DASH');
    await page.locator('#versus-guide-back').tap();
    await page.locator('#resume').tap();
    await waitFighting(page);
    await expectReachable(page, panel('dodge'));
  });

  test('a mirror keeps room above the fighters through rotation and 200% zoom', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport and touch input');
    await page.setViewportSize({ width: 320, height: 568 });
    await openLobby(page);
    for (const id of ['versus-mode-cpu', 'versus-seat-p1', 'versus-card-worker', 'versus-ready-p1']) {
      await page.locator('#' + id).tap();
    }
    await chooseCpuOpponent(page, 'worker', { touch: true });
    await confirmArenaStep(page, { touch: true });
    await waitFighting(page);
    for (const [width, height] of [[320, 568], [568, 320], [422, 195]] as const) {
      await page.setViewportSize({ width, height });
      await page.clock.runFor(64);
      await expectInsideViewport(page, '#arena');
      const canvas = (await page.locator('#arena').boundingBox())!;
      const timer = (await page.locator('#timer').boundingBox())!;
      expect(Math.abs(canvas.height - canvas.width * 9 / 16)).toBeLessThan(1);
      expect(timer.y + timer.height).toBeLessThanOrEqual(canvas.y + 1);
      for (const control of ['#pause', panel('dodge')]) {
        await expectInsideViewport(page, control);
        await expectReachable(page, control);
      }
    }
  });

  for (const locale of ['ru', 'en'] as const) {
    test(`Angelika's three attack controls fit their labels and act independently in ${locale}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport and touch input');
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 320, height: 568 });
      await pinRoundSeed(page);
      await openLobby(page, locale);
      for (const id of ['versus-mode-cpu', 'versus-seat-p1', 'versus-card-angelika', 'versus-ready-p1']) {
        await page.locator('#' + id).tap();
      }
      await chooseCpuOpponent(page, 'worker', { touch: true });
      await confirmArenaStep(page, { touch: true });
      await waitFighting(page);
      await expect(page.locator(panel('dodge'))).toBeHidden();
      await expect(page.locator(panel('heavy'))).toHaveText(locale === 'ru' ? 'СИЛЬНЫЙ' : 'HEAVY');
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      for (const [width, height] of [[320, 568], [568, 320], [422, 195], [390, 844]] as const) {
        await page.setViewportSize({ width, height });
        await page.clock.runFor(64);
        for (const action of ['block', 'light', 'heavy']) {
          const selector = panel(action);
          await expectInsideViewport(page, selector);
          await expectReachable(page, selector);
          const fits = await page.locator(selector).evaluate(button => {
            const box = button.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(button);
            const text = range.getBoundingClientRect();
            return box.width >= 44 && box.height >= 44 && text.width > 0 &&
              text.left >= box.left && text.right <= box.right && text.top >= box.top && text.bottom <= box.bottom;
          });
          expect(fits, `${action} label and target at ${width}×${height}`).toBe(true);
        }
      }
      const arena = page.locator('#arena');
      const finger = touchFinger(page, await page.context().newCDPSession(page));
      await finger.down(panel('block'));
      await page.clock.runFor(50);
      await expect(arena).toHaveAttribute('data-player-blocking', 'true');
      await finger.up();
      await page.clock.runFor(50);
      await expect(arena).toHaveAttribute('data-player-blocking', 'false');
      for (const [key, move] of [['light', 'angelikaNearPalm'], ['heavy', 'angelikaOverheadCrack']]) {
        await page.locator(panel(key)).tap();
        await page.clock.runFor(48);
        await expect(arena).toHaveAttribute('data-player-action', move);
        expect(await runUntil(page, 1500, () => idle(page))).toBe(true);
      }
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
    await confirmArenaStep(page, { touch: true });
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
    await expect(page.locator(panel('dodge'))).toHaveText('РЫВОК');

    // The pause guide quotes the panel's own button names (#463): the Worker's
    // legs are SWEEP and OVERHEAD, and no Boxer leg name shows up anywhere.
    await page.locator('#pause').tap();
    await page.locator('#pause-guide').tap();
    const commands = await guideCommands(page);
    expect(commands).toContain('РЫВОК');
    expect(commands, 'the guide prints the panel word for the lead leg').toContain('ПОДСЕЧКА');
    expect(commands, 'the guide prints the panel word for the rear leg').toContain('СВЕРХУ');
    expect(commands.some(command => command.includes('НОГА')), 'the Boxer leg names stay out').toBe(false);
    await expect(page.locator('#versus-guide-list')).toContainText('УДАР');
  });

  test('the Boxer touch guide quotes the English panel names', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 844, height: 390 });
    await openLobby(page, 'en');
    await page.locator('#versus-mode-cpu').tap();
    await page.locator('#versus-seat-p1').tap();
    await page.locator('#versus-card-boxer').tap();
    await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
    await page.locator('#versus-ready-p1').tap();
    await confirmArenaStep(page, { touch: true });
    const arena = page.locator('#arena');
    for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
    await page.clock.runFor(3600);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');

    // The panel reads STRIKE, HEAVY and the Boxer leg names in this locale.
    await expect(page.locator(panel('light'))).toContainText('STRIKE');
    await expect(page.locator(panel('heavy'))).toContainText('HEAVY');
    await expect(page.locator(panel('leadKick'))).toContainText('FRONT LEG');

    // The pause guide repeats exactly those words (#463), not HIT or STRONG.
    await page.locator('#pause').tap();
    await page.locator('#pause-guide').tap();
    const commands = await guideCommands(page);
    expect(commands, 'the guide prints the panel word for the light button').toContain('STRIKE');
    expect(commands, 'the guide prints the panel word for the heavy button').toContain('HEAVY');
    expect(commands, 'the guide prints the panel word for the lead leg').toContain('FRONT LEG');
    expect(commands, 'the guide prints the panel word for the rear leg').toContain('REAR LEG');
    expect(commands.some(command => /\b(HIT|STRONG)\b/.test(command)), 'the generic labels stay out').toBe(false);
    expect(commands.some(command => /SWEEP|OVERHEAD/.test(command)), 'the Worker leg names stay out').toBe(false);
  });

  test('the first roster tap joins either human side without confirming, while a swipe only scrolls', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    await page.setViewportSize({ width: 320, height: 568 });
    await openLobby(page);
    await page.locator('#versus-mode-cpu').tap();
    const strip = page.locator('.versus-select-roster');
    const finger = touchFinger(page, await page.context().newCDPSession(page));
    const box = (await page.locator('#versus-card-worker').boundingBox())!;
    await finger.down('#versus-card-worker');
    for (const dx of [20, 40, 60, 80]) await finger.moveTo(box.x + box.width / 2 - dx, box.y + box.height / 2);
    await finger.up();
    await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);

    for (const side of ['p1', 'p2']) {
      if (side === 'p2') await page.locator('#versus-cpu-seat-toggle').tap();
      const seat = page.locator(`#versus-seat-${side}`);
      await expect(seat).toHaveAttribute('data-joined', 'false');
      await page.locator('#versus-card-officer').tap();
      await expect(seat).toHaveAttribute('data-source', 'touch');
      await expect(seat).toHaveAttribute('data-character', 'officer');
      await expect(seat).toHaveAttribute('data-ready', 'false');
      await expect(page.locator('#arena-start')).toBeDisabled();
      await page.locator('#versus-card-worker').tap();
      await expect(seat).toHaveAttribute('data-character', 'worker');
    }
  });

  test('P2 keeps the touch controls through results, reselection and a fresh CPU match', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 568, height: 320 });
    await pinRoundSeed(page);
    await openLobby(page);
    await page.locator('#versus-mode-cpu').tap();
    await page.locator('#versus-cpu-seat-toggle').tap();
    await page.locator('#versus-seat-p2').tap();
    await page.locator('#versus-card-grandma').tap();
    await page.locator('#versus-ready-p2').tap();
    await confirmArenaStep(page, { touch: true, arena: 'precinct-office' });
    await waitFighting(page);
    const fight = page.locator('.versus-fight');
    await expect(fight).toHaveAttribute('data-p2-device', 'touch');
    await page.locator(panel('light')).tap();
    await spendFighting(page);
    await waitNextLaunch(page, '2');
    await waitFighting(page);
    await toResult(page);
    await page.locator('#versus-reselect').tap();
    const p2 = page.locator('#versus-seat-p2');
    await expect(p2).toHaveAttribute('data-source', 'touch');
    await page.locator('#versus-mode-cpu').tap();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-human-seat', 'p2');
    await expect(p2).toHaveAttribute('data-source', 'touch');
    await expect(p2).toHaveAttribute('data-ready', 'false');
    await expect(page.locator('#versus-card-boxer')).toBeInViewport({ ratio: 1 });
    await page.locator('#versus-card-worker').tap();
    await page.locator('#versus-ready-p2').tap();
    await confirmArenaStep(page, { touch: true });
    await waitFighting(page);
    await expect(fight).toHaveAttribute('data-p2-device', 'touch');
    await expect(page.locator('#versus-score')).toHaveText('0–0');
    await expect(page.locator(panel('light'))).toBeVisible();
  });

  for (const locale of ['ru', 'en'] as const) {
    test(`portrait plates fit every fighter through rotation and confirmation in ${locale}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      const portrait = { width: 320, height: 568 };
      const landscape = { width: 568, height: 320 };
      await page.setViewportSize(portrait);
      await openLobby(page, locale);
      await page.locator('#versus-mode-cpu').tap();
      await page.locator('#versus-cpu-seat-toggle').tap();
      await page.locator('#versus-seat-p2').tap();
      await page.evaluate(() => document.fonts.ready);
      const plates = page.locator('.versus-select-plate');
      await expect(plates).toHaveCount(2);
      const checkNames = async () => {
        await page.clock.runFor(64);
        const clipped = await plates.evaluateAll(plates => plates.flatMap(plate => {
          const label = plate.querySelector('.versus-select-seat-name')!;
          const range = document.createRange();
          range.selectNodeContents(label);
          const text = range.getBoundingClientRect();
          const bounds = plate.getBoundingClientRect();
          const portrait = plate.closest('figure')!.getBoundingClientRect();
          const mark = plate.querySelector('.versus-select-mark')!.getBoundingClientRect();
          const overlaps = text.bottom > mark.top && text.top < mark.bottom && text.left < mark.right;
          return text.width > 0 && text.left >= bounds.left + 2 && text.right <= bounds.right - 2
            && text.top >= bounds.top && text.bottom <= bounds.bottom && !overlaps
            && bounds.top >= portrait.top && bounds.bottom <= portrait.bottom ? [] : [label.textContent];
        }));
        expect(clipped).toEqual([]);
      };
      for (const size of [portrait, landscape]) {
        await page.setViewportSize(size);
        for (const card of await page.locator('.versus-select-card').all()) {
          await card.tap();
          await expect(card).toHaveAttribute('data-p2', 'cursor');
          await checkNames();
        }
      }
      await page.locator('#versus-card-officer').tap();
      await page.setViewportSize({ width: 422, height: 195 });
      await checkNames();
      await expect(plates.last()).toBeInViewport({ ratio: 1 });
      await page.locator('#versus-ready-p2').tap();
      await page.setViewportSize(landscape);
      await checkNames();
      await page.setViewportSize(portrait);
      await checkNames();
    });
  }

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
    await page.locator('#versus-card-officer').tap();
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'keys-p1');
    await page.locator('#versus-ready-p1').tap();
    await confirmArenaStep(page, { touch: true });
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
    await page.locator('#versus-card-officer').tap();
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
    await page.locator('#versus-seat-p1').tap();
    await page.locator('#versus-seat-p2').tap();
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'keys-p1');
    await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'keys-p2');
    await page.locator('#versus-ready-p1').tap();
    await page.locator('#versus-ready-p2').tap();
    await confirmArenaStep(page);
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
    for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
    await expect(arena).toHaveAttribute('data-phase', 'countdown');
    await expect(page.locator('.versus-fight')).toHaveAttribute('data-p1-device', 'keys-p1');
    await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-device', 'keys-p2');
    await expect(page.locator('.versus-fight .touch-controls')).toBeHidden();
  });

  test('an Officer Dog tap spends that seat\'s call and the round keeps running at 844x390 (#623)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 844, height: 390 });
    await openLobby(page);
    await page.locator('#versus-mode-cpu').tap();
    await page.locator('#versus-seat-p1').tap();
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'touch');
    await page.locator('#versus-card-officer').tap();
    await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p1', 'cursor');
    await page.locator('#versus-ready-p1').tap();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    await chooseCpuOpponent(page, 'boxer', { touch: true });
    await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('Манекен · Боксёр');
    await confirmArenaStep(page, { touch: true });
    const arena = page.locator('#arena');
    for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
    await page.clock.runFor(3600);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');

    const cdp = await page.context().newCDPSession(page);
    const finger = touchFinger(page, cdp);
    const dogButton = panel('dogSummon');
    const boxerHp = async (): Promise<number> =>
      Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim());
    const clock = async (): Promise<number> => Number(await arena.getAttribute('data-time'));
    /** The technique list scrolls: every gesture starts on a fully visible, hit-testable Dog button. */
    const revealDog = async (): Promise<void> => {
      await page.locator(dogButton).evaluate(element => element.scrollIntoView({ block: 'nearest' }));
      await expectReachable(page, dogButton);
    };
    await expect(page.locator(dogButton)).toBeVisible();
    // The repeatable call keeps no HUD count (#644): no seat dataset, no row.
    await expect(page.locator('#player-dog')).toHaveCount(0);
    expect(await page.evaluate(() => document.querySelector('.arena-shell canvas')?.hasAttribute('data-player-dog'))).toBe(false);

    // A cancelled tap and a drag past the tap slop start no call: the committed
    // call would bite within a second, so the standing health stays whole.
    const before = await clock();
    await revealDog();
    await finger.down(dogButton);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await page.clock.runFor(1500);
    expect(await boxerHp(), 'a cancelled tap starts no call').toBe(200);
    await revealDog();
    const box = await page.locator(dogButton).boundingBox();
    expect(box, 'the Dog button has a box').not.toBeNull();
    await finger.downAt(box!.x + box!.width / 2, box!.y + box!.height / 2);
    for (let step = 1; step <= 6; step++) await finger.moveTo(box!.x + box!.width / 2, box!.y + box!.height / 2 - step * 25);
    await finger.up();
    await page.clock.runFor(1500);
    expect(await boxerHp(), 'a dragged tap starts no call').toBe(200);
    expect(await clock(), 'the fight clock keeps advancing').toBeGreaterThan(before);
    expect(errors, 'no page error so far').toEqual([]);

    // The reported freeze: the clean tap must reach the model as the call
    // request. The shared gate still decides, so a tap that lands while the
    // Officer is busy is repeated the way a player would repeat it. The bite
    // is the observable that the committed call ran its dog.
    let bitten = false;
    for (let attempt = 0; attempt < 5 && !bitten; attempt++) {
      expect(await runUntil(page, 2500, () => idle(page)), 'the Officer is free').toBe(true);
      await revealDog();
      await finger.down(dogButton);
      await finger.up();
      bitten = await runUntil(page, 3000, async () => (await boxerHp()) < 200);
    }
    expect(bitten, 'the tap commits the Officer call and its dog bites').toBe(true);
    const bittenAt = await clock();
    expect(errors, 'the tap raises no page error').toEqual([]);

    // A second tap inside the running wait starts no second bite and leaves combat running.
    const healthAfterBite = await boxerHp();
    await revealDog();
    await finger.down(dogButton);
    await finger.up();
    await page.clock.runFor(1200);
    expect(await boxerHp(), 'a second tap starts no second dog').toBe(healthAfterBite);
    expect(await clock(), 'the fight clock keeps advancing').toBeGreaterThan(bittenAt);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');
    expect(errors, 'no page error at all').toEqual([]);
    await page.screenshot({ path: info.outputPath('versus-touch-dog-call.png') });
  });

  test('a short portrait keeps the arena, HUD and Pause usable (#775)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await openTouchCpuMatch(page);

    const shell = '.versus-fight .arena-shell';
    const hud = ['#timer', '.worker-hud .health-track', '.player-hud .health-track', '#pause'] as const;
    const primaries = ['left', 'right', 'down', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick'] as const;

    const boxOf = async (selector: string) => {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} has a box`).not.toBeNull();
      return box!;
    };

    const expectStacked = async (): Promise<void> => {
      const arena = await boxOf(shell);
      const controls = await boxOf('.versus-fight .touch-controls');
      expect(arena.width, 'the stacked arena keeps a readable width').toBeGreaterThanOrEqual(240);
      expect(arena.height, 'the stacked arena keeps a readable height').toBeGreaterThanOrEqual(120);
      expect(controls.y, 'the panel sits below the arena').toBeGreaterThanOrEqual(arena.y + arena.height - 8);
      const list = await page.locator('.versus-fight .technique-controls').evaluate(element => {
        const box = element.getBoundingClientRect();
        return { overflowY: getComputedStyle(element).overflowY, top: box.top, bottom: box.bottom };
      });
      expect(['auto', 'scroll'], 'the technique list scrolls in its own area').toContain(list.overflowY);
      const viewport = page.viewportSize()!;
      expect(list.top, 'the technique list starts on screen').toBeGreaterThanOrEqual(-1);
      expect(list.bottom, 'the technique list ends on screen').toBeLessThanOrEqual(viewport.height + 1);
    };

    const expectSideBySide = async (): Promise<void> => {
      const arena = await boxOf(shell);
      const controls = await boxOf('.versus-fight .touch-controls');
      expect(controls.x, 'the panel owns the column beside the arena').toBeGreaterThanOrEqual(arena.x + arena.width - 8);
      expect(controls.y, 'the panel shares the arena row').toBeLessThan(arena.y + arena.height / 2);
    };

    const expectPlayable = async (): Promise<void> => {
      const arena = await boxOf(shell);
      await expectInsideViewport(page, shell);
      for (const selector of hud) {
        await expectInsideViewport(page, selector);
        const box = await boxOf(selector);
        expect(box.width, `${selector} has a visible width`).toBeGreaterThanOrEqual(8);
        expect(box.height, `${selector} has a visible height`).toBeGreaterThanOrEqual(8);
        expect(box.x, `${selector} stays inside the arena`).toBeGreaterThanOrEqual(arena.x - 1);
        expect(box.y, `${selector} stays inside the arena`).toBeGreaterThanOrEqual(arena.y - 1);
        expect(box.x + box.width, `${selector} stays inside the arena`).toBeLessThanOrEqual(arena.x + arena.width + 1);
        expect(box.y + box.height, `${selector} stays inside the arena`).toBeLessThanOrEqual(arena.y + arena.height + 1);
      }
      const pause = await boxOf('#pause');
      expect(pause.width, 'pause hit width').toBeGreaterThanOrEqual(44);
      expect(pause.height, 'pause hit height').toBeGreaterThanOrEqual(44);
      await expectReachable(page, '#pause');
      for (const action of primaries) {
        await expectInsideViewport(page, panel(action));
        await expectReachable(page, panel(action));
      }
    };

    for (const size of [{ width: 320, height: 540 }, { width: 320, height: 560 }, { width: 320, height: 561 }] as const) {
      await page.setViewportSize(size);
      await expectStacked();
      await expectPlayable();
      await page.screenshot({ path: info.outputPath(`versus-short-portrait-${size.width}x${size.height}.png`) });
    }

    await page.setViewportSize({ width: 320, height: 540 });
    await page.locator('#pause').tap();
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
    await page.locator('#resume').tap();
    await waitFighting(page);
    await page.locator('#pause').tap();
    await expect(page.locator('#pause-card')).toBeVisible();
    await page.locator('#versus-quit').tap();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');

    await page.setViewportSize({ width: 390, height: 844 });
    await openTouchCpuMatch(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await expectSideBySide();
    await expectPlayable();
    await page.locator('#pause').tap();
    await expect(page.locator('#pause-card')).toBeVisible();
    await page.locator('#resume').tap();
    await waitFighting(page);
    await page.screenshot({ path: info.outputPath('versus-short-portrait-844x390.png') });
  });
});
