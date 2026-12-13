import { expect, test, type CDPSession, type Page } from '@playwright/test';

/**
 * The Officer crouch-kick chords on a portrait phone (#689): Down, both
 * relative directions and Front Leg must be fully exposed at once, so the
 * player never has to scroll the arsenal between the direction row and the
 * leg row. Every gesture below runs through Chrome's own touch pipeline; the
 * measurements run before any scroll and after each chord to prove the
 * controls stayed put.
 *
 * The acceptance also swaps the sides (Back becomes the other direction) and
 * rotates the viewport while the same running session stays open.
 */
const required = ['left', 'down', 'right', 'leadKick'] as const;
const control = (page: Page, action: string) => page.locator(`.practice-page > .touch-controls [data-input="${action}"]`);
const attr = async (page: Page, key: string): Promise<string> => (await page.locator('#arena').getAttribute(`data-${key}`)) ?? '';

const idle = async (page: Page): Promise<boolean> =>
  (await attr(page, 'player-action')) === '' && (await attr(page, 'player-reaction')) === '';

async function runUntil(page: Page, limit: number, check: () => Promise<boolean>): Promise<boolean> {
  for (let elapsed = 0; elapsed < limit; elapsed += 20) {
    await page.clock.runFor(20);
    if (await check()) return true;
  }
  return false;
}

async function waitIdle(page: Page): Promise<void> {
  expect(await runUntil(page, 4000, () => idle(page)), 'the Officer is ready for the next gesture').toBe(true);
}

/** Loads practice and leaves a running free session with the Officer driven. */
async function openFreeOfficer(page: Page, locale: 'en' | 'ru'): Promise<void> {
  await page.addInitScript(value => localStorage.setItem('mu-boxer.locale', value), locale);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto('./practice.html?renderScale=0.25');
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').tap();
  await expect(page.locator('#arena')).toHaveAttribute('data-practice-mode', 'free', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup [data-player=officer]').tap();
  await expect(page.locator('#arena')).toHaveAttribute('data-free-player', 'officer', { timeout: 20_000 });
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await resume.tap();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(60);
}

/**
 * The panel opens on the tops of its rows: every required control must be
 * fully inside the panel's visible window and expose a real 44x44 target at
 * its centre, without scrolling the arsenal first.
 */
async function expectControlsExposed(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(actions => {
    const scroller = document.querySelector<HTMLElement>('.practice-page > .touch-controls')!;
    const view = scroller.getBoundingClientRect();
    return {
      scrollTop: scroller.scrollTop,
      scrollable: scroller.scrollHeight > scroller.clientHeight + 1,
      controls: actions.map(action => {
        const element = scroller.querySelector<HTMLElement>(`[data-input="${action}"]`)!;
        const rect = element.getBoundingClientRect();
        return {
          action,
          width: rect.width,
          height: rect.height,
          insidePanel: rect.top >= view.top - 0.5 && rect.bottom <= view.bottom + 0.5
            && rect.left >= view.left - 0.5 && rect.right <= view.right + 0.5,
          insideViewport: rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth,
          hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest<HTMLElement>('[data-input]')?.dataset.input ?? null,
        };
      }),
    };
  }, [...required]);
  expect(metrics.scrollTop, `${label}: the arsenal opens at its top`).toBe(0);
  expect(metrics.scrollable, `${label}: the remaining techniques still scroll`).toBe(true);
  for (const control of metrics.controls) {
    expect(control.width, `${label}: ${control.action} is at least 44 CSS px wide`).toBeGreaterThanOrEqual(44);
    expect(control.height, `${label}: ${control.action} is at least 44 CSS px tall`).toBeGreaterThanOrEqual(44);
    expect(control.insidePanel, `${label}: ${control.action} is not clipped by the arsenal window`).toBe(true);
    expect(control.insideViewport, `${label}: ${control.action} is inside the viewport`).toBe(true);
    expect(control.hit, `${label}: ${control.action} owns its centre`).toBe(control.action);
  }
}

/** Several real fingers through Chrome's touch pipeline, pressed one by one. */
function fingers(page: Page, cdp: CDPSession): { press(...actions: string[]): Promise<number[]>; lift(ids: number[]): Promise<void> } {
  const held: { x: number; y: number; id: number }[] = [];
  let nextId = 1;
  const send = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  return {
    async press(...actions) {
      const ids: number[] = [];
      for (const action of actions) {
        const box = await control(page, action).boundingBox();
        expect(box, `${action} has a box`).not.toBeNull();
        const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: nextId++ };
        await send('touchStart', [...held, point]);
        held.push(point);
        ids.push(point.id);
        await page.clock.runFor(60);
      }
      return ids;
    },
    async lift(ids) {
      const lifted = held.filter(point => ids.includes(point.id));
      for (const point of lifted) held.splice(held.indexOf(point), 1);
      await send('touchEnd', lifted);
    },
  };
}

async function chord(page: Page, actions: string[], liftOrder: 'technique-first' | 'directions-first'): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const hands = fingers(page, cdp);
  const ids = await hands.press(...actions);
  if (liftOrder === 'technique-first') {
    await hands.lift([ids.at(-1)!]);
    await hands.lift(ids.slice(0, -1));
  } else {
    await hands.lift(ids.slice(0, -1));
    await hands.lift([ids.at(-1)!]);
  }
  await cdp.detach();
}

/** The relative Back direction: the player faces the dummy from the held side. */
const back = async (page: Page): Promise<string> => (await attr(page, 'free-side')) === 'right' ? 'right' : 'left';

test.describe('Officer crouch-kick controls', () => {
  test.use({ hasTouch: true });
  test.setTimeout(360_000);

  for (const { width, height } of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    for (const locale of ['en', 'ru'] as const) {
      test(`the chord controls stay exposed at ${width}x${height} ${locale} through sides and rotation`, async ({ page }, info) => {
        test.skip(info.project.name !== 'desktop', 'explicit viewport with touch emulation');
        await page.setViewportSize({ width, height });
        await openFreeOfficer(page, locale);
        await expect(control(page, 'leadKick')).toHaveText(locale === 'ru' ? /ПЕРЕДНЯЯ НОГА/ : /FRONT LEG/);
        const at = `${width}x${height} ${locale}`;

        // Both crouch chords start without scrolling the arsenal.
        await expectControlsExposed(page, `${at}: initial`);
        await waitIdle(page);
        await chord(page, ['down', 'leadKick'], 'technique-first');
        expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerCrouchKick'), `${at}: Down + Front Leg`).toBe(true);
        await waitIdle(page);
        await expectControlsExposed(page, `${at}: after the crouch kick`);

        await chord(page, ['down', await back(page), 'leadKick'], 'directions-first');
        expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerSweep'), `${at}: Down + Back + Front Leg`).toBe(true);
        await waitIdle(page);

        // The side swap moves Back to the other direction; the row does not move.
        await page.locator('#practice-free-swap').tap();
        expect(await runUntil(page, 5000, async () => (await attr(page, 'free-side')) === 'right'), `${at}: sides swapped`).toBe(true);
        await waitIdle(page);
        await expectControlsExposed(page, `${at}: swapped`);
        await chord(page, ['down', 'right', 'leadKick'], 'technique-first');
        expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerSweep'), `${at}: swapped Down + Back + Front Leg`).toBe(true);
        await waitIdle(page);

        // Rotation keeps the same session: the control contract must survive it.
        await page.setViewportSize({ width: height, height: width });
        await page.clock.runFor(120);
        await expectControlsExposed(page, `${at}: rotated`);
        await waitIdle(page);
        await chord(page, ['down', await back(page), 'leadKick'], 'directions-first');
        expect(await runUntil(page, 800, async () => (await attr(page, 'player-action')) === 'officerSweep'), `${at}: rotated Down + Back + Front Leg`).toBe(true);
        await waitIdle(page);
        await page.setViewportSize({ width, height });
        await page.clock.runFor(120);
        await expectControlsExposed(page, `${at}: rotated back`);
      });
    }
  }
});
