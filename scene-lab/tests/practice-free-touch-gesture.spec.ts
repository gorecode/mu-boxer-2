import { expect, test, type CDPSession, type Page } from '@playwright/test';

/**
 * Free Practice on a phone (#690): the whole technique list lives in one
 * scrollable touch block, so a finger that swipes it must only scroll. Every
 * gesture below runs through Chrome's own touch pipeline — a real touch
 * start/move/end, never a synthetic click — and the deferred tap keeps the
 * directions the player held when the technique went down.
 */
const arena = (page: Page) => page.locator('#arena');
const panel = (page: Page) => page.locator('.practice-page > .touch-controls');
const button = (action: string) => `.practice-page > .touch-controls [data-input="${action}"]`;
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';

async function runUntil(page: Page, limit: number, check: () => Promise<boolean>): Promise<boolean> {
  for (let elapsed = 0; elapsed < limit; elapsed += 20) {
    await page.clock.runFor(20);
    if (await check()) return true;
  }
  return false;
}

const idle = async (page: Page): Promise<boolean> =>
  (await attr(page, 'player-action')) === '' && (await attr(page, 'player-reaction')) === '';

async function waitIdle(page: Page): Promise<void> {
  expect(await runUntil(page, 4000, () => idle(page)), 'the Officer is ready for the next gesture').toBe(true);
}

/** Loads practice and leaves a running free session with the Officer driven. */
async function openFreeOfficer(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.locale', 'en'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto('./practice.html?renderScale=0.25');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').tap();
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  const setup = page.locator('#practice-free-setup');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=officer]').tap();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'officer', { timeout: 20_000 });
}

/** Leaves the setup card and returns to the running exchange. */
async function backToFight(page: Page): Promise<void> {
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await resume.tap();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
}

/** One finger through Chrome's touch pipeline; it stays down until lifted. */
function oneFinger(page: Page, cdp: CDPSession): {
  downAt(x: number, y: number): Promise<void>;
  moveTo(x: number, y: number): Promise<void>;
  up(): Promise<void>;
  cancel(): Promise<void>;
} {
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  return {
    async downAt(x, y) { await send('touchStart', [{ x, y, id: 1 }]); },
    async moveTo(x, y) { await send('touchMove', [{ x, y, id: 1 }]); },
    async up() { await send('touchEnd', []); },
    async cancel() { await send('touchCancel', []); },
  };
}

/**
 * Several real fingers through Chrome's touch pipeline: press them one by one
 * and lift them in any chosen order or all together — the release order that
 * must not redefine the chord.
 */
function fingers(page: Page, cdp: CDPSession): {
  press(...selectors: string[]): Promise<number[]>;
  lift(id: number): Promise<void>;
  liftAll(): Promise<void>;
} {
  const held: { x: number; y: number; id: number }[] = [];
  let nextId = 1;
  const centre = async (selector: string): Promise<{ x: number; y: number }> => {
    const box = await page.locator(selector).boundingBox();
    expect(box, `${selector} has a box`).not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  };
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  return {
    async press(...selectors) {
      const ids: number[] = [];
      for (const selector of selectors) {
        const point = { ...(await centre(selector)), id: nextId++ };
        await send('touchStart', [...held, point]);
        held.push(point);
        ids.push(point.id);
      }
      return ids;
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

/** The centre of a fully visible, reachable technique button. */
async function reach(page: Page, action: string): Promise<{ x: number; y: number }> {
  const locator = page.locator(button(action));
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${action} has a box`).not.toBeNull();
  const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  const hit = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input]'), point);
  expect(hit, `${action} is the hit target at its centre`).toBe(true);
  return point;
}

/**
 * Scrolls the free-practice panel so the centre of every chord button is
 * inside it at once: the direction row and the technique row are two scroll
 * rows of one window, and a multi-finger chord needs both to be hittable.
 */
async function alignPanel(page: Page, ...actions: string[]): Promise<void> {
  const metrics = await page.evaluate(selectors => {
    const scroller = document.querySelector<HTMLElement>('.practice-page > .touch-controls')!;
    const view = scroller.getBoundingClientRect();
    const centres = selectors.map(selector => {
      const rect = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
      return rect.top - view.top + scroller.scrollTop + rect.height / 2;
    });
    return {
      top: view.top,
      bottom: view.bottom,
      low: Math.max(...centres) - view.height,
      high: Math.min(...centres),
    };
  }, actions.map(button));
  const target = Math.max(0, Math.ceil((metrics.low + metrics.high) / 2));
  await panel(page).evaluate((element, top) => { element.scrollTop = top; }, target);
  await page.clock.runFor(20);
  for (const action of actions) {
    const box = await page.locator(button(action)).boundingBox();
    expect(box, `${action} has a box`).not.toBeNull();
    const centre = box!.y + box!.height / 2;
    expect(centre, `${action} centre is inside the panel`).toBeGreaterThanOrEqual(metrics.top - 0.5);
    expect(centre, `${action} centre is inside the panel`).toBeLessThanOrEqual(metrics.bottom + 0.5);
    const hit = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input]'), {
      x: box!.x + box!.width / 2, y: centre,
    });
    expect(hit, `${action} is the hit target in the chord`).toBe(true);
  }
}

test.describe('free practice touch gestures', () => {
  test.use({ hasTouch: true });
  test.setTimeout(240_000);

  test('a swipe from either leg scrolls the panel and starts nothing at 390x844', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport with touch emulation');
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page);
    await backToFight(page);
    const cdp = await page.context().newCDPSession(page);
    const finger = oneFinger(page, cdp);
    const scroller = panel(page);
    expect(await scroller.evaluate(el => el.scrollHeight - el.clientHeight), 'the panel has room to scroll').toBeGreaterThan(20);

    for (const action of ['rearKick', 'leadKick']) {
      await waitIdle(page);
      // The three-row window opens on both leg rows (#689): start every swipe
      // from the top, where the technique list still has room to scroll down.
      await scroller.evaluate(element => { element.scrollTop = 0; });
      await page.clock.runFor(20);
      const start = await reach(page, action);
      const before = await scroller.evaluate(el => el.scrollTop);
      await finger.downAt(start.x, start.y);
      await page.clock.runFor(150);
      expect(await attr(page, 'player-action'), `touching ${action} starts nothing before the finger moves`).toBe('');
      for (let step = 1; step <= 6; step++) await finger.moveTo(start.x, start.y - step * 22);
      await finger.up();
      expect(await runUntil(page, 400, async () => (await scroller.evaluate(el => el.scrollTop)) > before), `the swipe on ${action} scrolls the panel`).toBe(true);
      await page.clock.runFor(400);
      expect(await attr(page, 'player-action'), `the swipe from ${action} queues no move`).toBe('');
    }
  });

  test('a deliberate standing Rear Leg tap starts exactly one kick', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport with touch emulation');
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page);
    await backToFight(page);
    const cdp = await page.context().newCDPSession(page);
    const finger = oneFinger(page, cdp);
    await waitIdle(page);

    const centre = await reach(page, 'rearKick');
    await finger.downAt(centre.x, centre.y);
    await page.clock.runFor(120);
    expect(await attr(page, 'player-action'), 'the pending tap waits for the lift').toBe('');
    await finger.up();
    expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerRearKick'), 'the clean tap starts the rear kick').toBe(true);
    await waitIdle(page);
    let second = false;
    for (let tick = 0; tick < 80 && !second; tick++) {
      await page.clock.runFor(20);
      second = (await attr(page, 'player-action')) !== '';
    }
    expect(second, 'the tap queued exactly one kick').toBe(false);
  });

  test('Down + Front Leg keeps its crouching kick in both release orders and together', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport with touch emulation');
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page);
    await backToFight(page);
    const cdp = await page.context().newCDPSession(page);
    const hands = fingers(page, cdp);
    const down = button('down'), leg = button('leadKick');

    const orders = [
      { label: 'Down lifted first', lift: async (ids: number[]) => { await hands.lift(ids[0]!); await hands.lift(ids[1]!); } },
      { label: 'Front Leg lifted first', lift: async (ids: number[]) => { await hands.lift(ids[1]!); await hands.lift(ids[0]!); } },
      { label: 'both lifted together', lift: async () => hands.liftAll() },
    ];
    for (const order of orders) {
      await waitIdle(page);
      await alignPanel(page, 'down', 'leadKick');
      const ids = await hands.press(down, leg);
      await page.clock.runFor(60);
      await order.lift(ids);
      expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerCrouchKick'),
        `${order.label}: the chord still selects the crouching kick`).toBe(true);
      await waitIdle(page);
    }
  });

  test('the Back chord selects the sweep while a plain Down chord keeps the crouch kick', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport with touch emulation');
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page);
    await backToFight(page);
    const cdp = await page.context().newCDPSession(page);
    const hands = fingers(page, cdp);
    const down = button('down'), back = button('left'), leg = button('leadKick');

    const sweep = async (label: string, lift: (ids: number[]) => Promise<void>): Promise<void> => {
      await waitIdle(page);
      await alignPanel(page, 'down', 'left', 'leadKick');
      const ids = await hands.press(down, back, leg);
      await page.clock.runFor(60);
      await lift(ids);
      expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerSweep'),
        `${label}: Down + Back + Front Leg selects the sweep`).toBe(true);
      await waitIdle(page);
    };
    await sweep('all lifted together', () => hands.liftAll());
    await sweep('Front Leg lifted first', async ids => { await hands.lift(ids[2]!); await hands.lift(ids[0]!); await hands.lift(ids[1]!); });
    await sweep('directions lifted first', async ids => { await hands.lift(ids[1]!); await hands.lift(ids[0]!); await hands.lift(ids[2]!); });

    // The same three fingers without Back keep the plain crouching kick: the
    // saved chord, not the release order, decides the move.
    await waitIdle(page);
    await alignPanel(page, 'down', 'leadKick');
    const plain = await hands.press(down, leg);
    await page.clock.runFor(60);
    await hands.lift(plain[1]!);
    await hands.lift(plain[0]!);
    expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerCrouchKick'),
      'Down + Front Leg without Back stays the crouching kick').toBe(true);
    await waitIdle(page);
  });

  test('a cancelled gesture starts nothing', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport with touch emulation');
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page);
    await backToFight(page);
    const cdp = await page.context().newCDPSession(page);
    const finger = oneFinger(page, cdp);
    await waitIdle(page);

    const centre = await reach(page, 'rearKick');
    await finger.downAt(centre.x, centre.y);
    await page.clock.runFor(150);
    await finger.cancel();
    await page.clock.runFor(600);
    expect(await attr(page, 'player-action'), 'the cancelled tap never starts a kick').toBe('');
    expect(await attr(page, 'player-reaction'), 'the cancelled tap leaves the Officer ready').toBe('');
    await expect(page.locator(button('rearKick'))).not.toHaveClass(/active/);

    // The cancelled press is gone, not parked: one fresh tap starts one kick.
    const again = await reach(page, 'rearKick');
    await finger.downAt(again.x, again.y);
    await page.clock.runFor(80);
    await finger.up();
    expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerRearKick'),
      'a fresh tap after the cancellation still starts the kick').toBe(true);
  });

  test('a drag out and back over a technique retires it and the next tap starts one kick (#725)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport with touch emulation');
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page);
    await backToFight(page);
    const cdp = await page.context().newCDPSession(page);
    const finger = oneFinger(page, cdp);
    await waitIdle(page);

    // The gesture leaves the button past the tap slop and comes back before the
    // lift: Chrome routes every move to the captured button, and the shared
    // layer keeps it a drag for good (#725).
    const centre = await reach(page, 'rearKick');
    await finger.downAt(centre.x, centre.y);
    await page.clock.runFor(80);
    await finger.moveTo(centre.x + 36, centre.y);
    await page.clock.runFor(40);
    await finger.moveTo(centre.x, centre.y);
    await page.clock.runFor(40);
    await finger.up();
    await page.clock.runFor(600);
    expect(await attr(page, 'player-action'), 'the drag out and back starts nothing').toBe('');
    expect(await attr(page, 'player-reaction'), 'the Officer stays ready').toBe('');
    await expect(page.locator(button('rearKick'))).not.toHaveClass(/active/);

    // The next ordinary tap is one intended kick, once.
    const again = await reach(page, 'rearKick');
    await finger.downAt(again.x, again.y);
    await page.clock.runFor(80);
    await finger.up();
    expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerRearKick'),
      'the following tap still starts the kick').toBe(true);
    await waitIdle(page);
    let second = false;
    for (let tick = 0; tick < 80 && !second; tick++) {
      await page.clock.runFor(20);
      second = (await attr(page, 'player-action')) !== '';
    }
    expect(second, 'one tap still queues exactly one kick').toBe(false);
  });

  test('a pause with a technique finger down retires it and the late lift starts nothing (#725)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport with touch emulation');
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page);
    await backToFight(page);
    const cdp = await page.context().newCDPSession(page);
    const finger = oneFinger(page, cdp);
    await waitIdle(page);

    // The finger stays down while the host pauses: the combat scope changed,
    // so the pending technique is retired with its pointer kept for the gate.
    const centre = await reach(page, 'rearKick');
    await finger.downAt(centre.x, centre.y);
    await page.clock.runFor(120);
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    // Resume from the keyboard: the practice host leaves the held finger to the
    // release gate and replays nothing, so the round comes back fighting.
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });

    // The lift from the paused round queues nothing in the resumed one.
    await finger.up();
    await page.clock.runFor(600);
    expect(await attr(page, 'player-action'), 'the release from the paused round starts nothing').toBe('');
    expect(await attr(page, 'player-reaction'), 'the Officer stays ready after the lift').toBe('');

    // A fresh tap after the resume is one intended kick.
    const again = await reach(page, 'rearKick');
    await finger.downAt(again.x, again.y);
    await page.clock.runFor(80);
    await finger.up();
    expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerRearKick'),
      'a fresh tap after the pause still starts the kick').toBe(true);
  });

  test('the Officer Dog tap commits once and a normal follow-up still acts (#725)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport with touch emulation');
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page);
    await backToFight(page);
    const cdp = await page.context().newCDPSession(page);
    const finger = oneFinger(page, cdp);
    await waitIdle(page);

    // The direct call is a deferred technique of the list: nothing on contact,
    // one voluntary request on the clean lift, and the arena runs the call.
    const dog = await reach(page, 'dogSummon');
    await finger.downAt(dog.x, dog.y);
    await page.clock.runFor(120);
    expect(await attr(page, 'player-dog'), 'the pending Dog tap requests nothing yet').toBe('');
    await finger.up();
    expect(await runUntil(page, 1200, async () => (await attr(page, 'player-dog')) !== ''),
      'the clean tap asks for the seat call').toBe(true);

    // The call itself holds the Officer until it leaves: a normal follow-up
    // action is checked once the seat is free again.
    expect(await runUntil(page, 6000, async () => (await attr(page, 'player-dog')) === ''),
      'the dog call finishes and frees the seat').toBe(true);
    await waitIdle(page);
    const kick = await reach(page, 'rearKick');
    await finger.downAt(kick.x, kick.y);
    await page.clock.runFor(80);
    await finger.up();
    expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerRearKick'),
      'the follow-up kick still acts').toBe(true);
  });
});
