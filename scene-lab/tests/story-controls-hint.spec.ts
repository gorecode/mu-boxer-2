import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2, type KeyboardProfile } from '../src/game/controls.ts';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';

// Issue #1008: the first Story fight teaches the live controls before the
// first required response. The compact hint rides the toolbar row of the
// embedded fight; every keycap follows the saved keyboard profile, a
// dismissal lasts the session and a retry launch shows the bindings again.
const origin = harness.previewBase;
const scene = (id: string) => scenes.find((item) => item.id === id)!;
const duration = (id: string) => scene(id).duration;
const body = (page: Page) => page.locator('body');
const arena = (page: Page) => page.locator('#arena');
const cutscene = (page: Page) => page.locator('#game-scene');
const hint = (page: Page) => page.locator('#controls-hint');
const reopen = (page: Page) => page.locator('#controls-hint-open');
const num = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));

test.use({ viewport: { width: 1366, height: 768 } });

interface Route { renderScale?: number; settings?: Record<string, unknown> }
const gameUrl = ({ renderScale }: Route = {}) =>
  `${origin}/game.html${renderScale === undefined ? '' : `?renderScale=${renderScale}`}`;

async function openGame(page: Page, route: Route = {}): Promise<void> {
  if (route.settings) {
    await page.addInitScript(saved => localStorage.setItem('mu-boxer.settings', JSON.stringify(saved)), route.settings);
  }
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl(route));
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
}

/** The acceptance rebind (#1008): the light hand leaves J for I, block leaves L for O. */
const reboundSettings = (locale = 'ru'): Record<string, unknown> => {
  const p1 = { ...DEFAULT_KEYBOARD_P1 } as Record<keyof KeyboardProfile, string[]>;
  p1.light = ['KeyI'];
  p1.block = ['KeyO'];
  return {
    version: 1,
    locale,
    soundEnabled: false,
    dev: { showHitboxes: false },
    controls: { keyboard: { p1, p2: DEFAULT_KEYBOARD_P2 } },
  };
};

/** Starts a new run and lands in the loaded first fight: natural or skipped cutscenes. */
async function reachFight(page: Page, route: Route = {}, skipScenes = false): Promise<void> {
  await openGame(page, route);
  await page.locator('#new-game').click();
  // A saved chapter from an earlier run asks once before New Game replaces it.
  if (await page.locator('#confirm-new-game').count()) await page.locator('#confirm-new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  if (skipScenes) {
    await skipIntro(page);
    await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    await skipIntro(page);
  } else {
    await page.clock.runFor(duration('prologue') + 500);
    await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    await page.clock.runFor(duration('worker') + 500);
  }
  await expect(arena(page)).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
}

/** Waits for the named Worker commitment through real frame pumps. */
async function waitForWorkerAction(page: Page, kind: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if ((await arena(page).getAttribute('data-worker-action')) === kind) return;
    await page.clock.runFor(25);
  }
  expect(await arena(page).getAttribute('data-worker-action')).toBe(kind);
}

const hintKeycaps = (page: Page): Promise<Record<string, string>> => page.evaluate(() =>
  Object.fromEntries([...document.querySelectorAll<HTMLElement>('[data-hint-key]')]
    .map(kbd => [kbd.dataset.hintKey!, kbd.textContent!.trim()])));

/**
 * The strip must not cover the arena or the pause button it shares the row
 * with, and its own center must be the topmost point: real reachability, not
 * mere visibility.
 */
async function expectHintClear(page: Page): Promise<void> {
  const probe = await page.evaluate(() => {
    const hintNode = document.querySelector<HTMLElement>('#controls-hint');
    if (!hintNode) return 'missing';
    const overlap = (a: DOMRect, b: DOMRect) =>
      !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    const rect = hintNode.getBoundingClientRect();
    const arenaRect = document.querySelector<HTMLElement>('#arena')!.getBoundingClientRect();
    const pauseRect = document.querySelector<HTMLElement>('#pause')!.getBoundingClientRect();
    const at = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const covered = at && (at === hintNode || hintNode.contains(at)) ? 'ok' : `covered-by:${(at?.id || at?.className || at?.tagName || 'none')}`;
    return { rect, overlapsArena: overlap(rect, arenaRect), overlapsPause: overlap(rect, pauseRect), covered };
  });
  expect(probe, 'hint present').not.toBe('missing');
  const { rect, overlapsArena, overlapsPause, covered } = probe as Exclude<typeof probe, string>;
  expect(rect.width, 'hint has width').toBeGreaterThan(0);
  expect(rect.height, 'hint keeps the toolbar row height').toBeLessThanOrEqual(60);
  expect(overlapsArena, 'hint clears the arena').toBe(false);
  expect(overlapsPause, 'hint clears the pause button').toBe(false);
  expect(covered, 'hint center is its own point').toBe('ok');
}

test('the natural path shows the live bindings before the first windup and the keys act (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await reachFight(page, { renderScale: 0.25 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await expect(hint(page)).toBeVisible();
  await expect(reopen(page)).toBeHidden();
  expect(await hintKeycaps(page)).toEqual({ left: 'A', right: 'D', light: 'J', block: 'L' });
  expect(await num(page, 'worker-action')).toBe(0);
  await page.screenshot({ path: info.outputPath('hint-countdown-1366x768-ru.png') });

  await expectHintClear(page);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await num(page, 'worker-action')).toBe(0);

  // The displayed walk keys move the fighter.
  await arena(page).focus();
  const x0 = await num(page, 'player-x');
  await page.keyboard.down('KeyD');
  await page.clock.runFor(300);
  await page.keyboard.up('KeyD');
  expect(await num(page, 'player-x')).toBeGreaterThan(x0);

  // The displayed hit key throws the basic jab; the fixed-step loop samples
  // the press on the next pumped frames.
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(600);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');

  // The displayed block key meets the first required response: the spin.
  await waitForWorkerAction(page, 'spin');
  await expect(page.locator('#fight-hint')).toContainText('ДВА УДАРА');
  await page.keyboard.down('KeyL');
  await page.clock.runFor(700);
  await expect(page.locator('#guard-state')).toHaveAttribute('data-state', /high|impact/);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await page.keyboard.up('KeyL');
  await page.screenshot({ path: info.outputPath('hint-block-spin-1366x768-ru.png') });
});

test('the skipped cutscene path presents the same bindings in time (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await reachFight(page, { renderScale: 0.25 }, true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await expect(hint(page)).toBeVisible();
  expect(await hintKeycaps(page)).toEqual({ left: 'A', right: 'D', light: 'J', block: 'L' });
  expect(await num(page, 'worker-action')).toBe(0);
  await expectHintClear(page);
});

test('a remapped key rewrites the hint and the displayed action follows it (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await reachFight(page, { renderScale: 0.25, settings: reboundSettings() }, true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  expect(await hintKeycaps(page)).toEqual({ left: 'A', right: 'D', light: 'I', block: 'O' });

  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  // The displayed letter fires the action: I jabs, the dead J does nothing.
  await page.keyboard.press('KeyI');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  // The displayed block letter meets the spin.
  await waitForWorkerAction(page, 'spin');
  await page.keyboard.down('KeyO');
  await page.clock.runFor(700);
  await expect(page.locator('#guard-state')).toHaveAttribute('data-state', /high|impact/);
  await page.keyboard.up('KeyO');
});

test('the hint reads English words under the en locale (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await reachFight(page, { renderScale: 0.25, settings: reboundSettings('en') }, true);
  await expect(hint(page)).toBeVisible();
  await expect(hint(page)).toContainText('block');
  await expect(hint(page)).toContainText('hit');
  await expect(hint(page)).toContainText('move');
  await expect(hint(page)).toHaveAttribute('aria-label', 'Fight controls');
  expect(await hintKeycaps(page)).toEqual({ left: 'A', right: 'D', light: 'I', block: 'O' });
});

test('a dismissal lasts the session, the fight never stops and the reopen chip restores it (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await reachFight(page, { renderScale: 0.25 }, true);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await page.locator('#controls-hint-close').click();
  await expect(hint(page)).toBeHidden();
  await expect(reopen(page)).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // The keyboard never lost the fighter: the walk keys still act.
  await arena(page).focus();
  const x0 = await num(page, 'player-x');
  await page.keyboard.down('KeyD');
  await page.clock.runFor(300);
  await page.keyboard.up('KeyD');
  expect(await num(page, 'player-x')).toBeGreaterThan(x0);
  await page.screenshot({ path: info.outputPath('hint-dismissed-1366x768-ru.png') });

  await reopen(page).click();
  await expect(hint(page)).toBeVisible();
  await expect(reopen(page)).toBeHidden();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
});

test('a retry launch shows the bindings again (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await reachFight(page, { renderScale: 0.25 }, true);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#controls-hint-close').click();
  await expect(hint(page)).toBeHidden();

  // A real defeat: the player stands still until the round ends.
  for (let i = 0; i < 12 && (await arena(page).getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await expect(hint(page)).toBeVisible();
  await expect(reopen(page)).toBeHidden();
  expect(await hintKeycaps(page)).toEqual({ left: 'A', right: 'D', light: 'J', block: 'L' });
});

test('the strip serves the short laptop window and yields to the touch panel at the 200% zoom equivalent (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await reachFight(page, { renderScale: 0.25 }, true);
  // Short laptop (13" windowed): the keycap strip stays visible and clear.
  await page.setViewportSize({ width: 1280, height: 700 });
  await expect(hint(page)).toBeVisible();
  await expectHintClear(page);
  await page.screenshot({ path: info.outputPath('hint-laptop-1280x700-ru.png') });
  // 200% text/scale equivalent (683×384 CSS): the short-landscape grid hides
  // the keyboard strip and the labelled touch panel with the same live
  // keycaps teaches the bindings instead — no clipped strip remains.
  await page.setViewportSize({ width: 683, height: 384 });
  await expect(hint(page)).toBeHidden();
  await expect(page.locator('[data-input=light]')).toBeVisible();
  await expect(page.locator('[data-input=light]')).toContainText('УДАР');
  await expect(page.locator('[data-input=block]')).toBeVisible();
  await page.screenshot({ path: info.outputPath('hint-zoom200-683x384-ru.png') });
});

test('a coarse pointer keeps the touch panel and never the keyboard strip (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'coarse-pointer route');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await reachFight(page, { renderScale: 0.25 }, true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await expect(hint(page)).toBeHidden();
  await expect(reopen(page)).toBeHidden();
  await expect(page.locator('[data-input=light]')).toBeVisible();
  await expect(page.locator('[data-input=light]')).toContainText('УДАР');
  await expect(page.locator('[data-input=block]')).toContainText('БЛОК');
});
