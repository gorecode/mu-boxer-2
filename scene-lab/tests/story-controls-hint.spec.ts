import { pinRoundSeed } from './round-seed.ts';
import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2, type KeyboardProfile } from '../src/game/controls.ts';
import { campaignStorageKey, encodeCampaign } from '../src/game/campaign.ts';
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

// The fake clock alone cannot deliver the resize event.
async function resizeTo(page: Page, width: number, height: number): Promise<void> {
  const seen = page.evaluate(() => new Promise<void>(resolve => window.addEventListener('resize', () => resolve(), { once: true })));
  await page.setViewportSize({ width, height });
  await seen;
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
  await pinRoundSeed(page);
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
  expect(await num(page, 'time')).toBe(0);

  await arena(page).focus();
  const x0 = await num(page, 'player-x');
  await page.keyboard.down('KeyD');
  await page.clock.runFor(32);
  expect(await num(page, 'player-x')).toBeGreaterThan(x0);
  expect(await num(page, 'time')).toBeGreaterThan(0);
  await page.clock.runFor(268);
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

test('the visible strip holds the live fight for a bounded read, then it runs on its own (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await pinRoundSeed(page);
  await reachFight(page, { renderScale: 0.25 }, true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await expect(hint(page)).toBeVisible();
  // Measure from the initial hint, including the countdown.
  const expectWaiting = async (label: string): Promise<void> => {
    await expect(arena(page), label).toHaveAttribute('data-phase', 'fighting');
    await expect(arena(page), label).toHaveAttribute('data-worker-action', '');
    await expect(hint(page), label).toBeVisible();
    expect(await num(page, 'time'), `${label}: combat time`).toBe(0);
    await expect(page.locator('#player-hp'), label).toHaveText('200 / 200');
    await expect(page.locator('#worker-hp'), label).toHaveText('240 / 240');
  };
  const x0 = await num(page, 'player-x');

  await page.clock.runFor(1800);
  await expectWaiting('after the countdown');
  await page.clock.runFor(2200);
  await expectWaiting('four seconds in');
  await page.clock.runFor(1000);
  await expectWaiting('five seconds in');
  expect(await num(page, 'player-x')).toBe(x0);
  await expect(page.locator('#timer')).toHaveText('90');

  await page.clock.runFor(1100);
  expect(await num(page, 'time')).toBeGreaterThan(0);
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
  await pinRoundSeed(page);
  await reachFight(page, { renderScale: 0.25, settings: reboundSettings() }, true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  expect(await hintKeycaps(page)).toEqual({ left: 'A', right: 'D', light: 'I', block: 'O' });

  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  await page.clock.runFor(500);
  expect(await num(page, 'time')).toBe(0);
  // The first remapped tap must both start combat and land the jab.
  await page.keyboard.press('KeyI');
  await page.clock.runFor(32);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  expect(await num(page, 'time')).toBeGreaterThan(0);
  await page.clock.runFor(788);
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
  expect(await num(page, 'time')).toBe(0);
  await page.locator('#controls-hint-close').click();
  await expect(hint(page)).toBeHidden();
  await expect(reopen(page)).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(100);
  expect(await num(page, 'time')).toBeGreaterThan(0);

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
  const timeAtReopen = await num(page, 'time');
  await page.clock.runFor(200);
  expect(await num(page, 'time')).toBeGreaterThan(timeAtReopen);
});

test('a pause during the read keeps the fight waiting and never restarts the read (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await pinRoundSeed(page);
  await reachFight(page, { renderScale: 0.25 }, true);
  await expect(hint(page)).toBeVisible();
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await num(page, 'time')).toBe(0);

  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.clock.runFor(5000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  expect(await num(page, 'time')).toBe(0);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await expect(page.locator('#timer')).toHaveText('90');

  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(hint(page)).toBeVisible();
  expect(await num(page, 'time')).toBe(0);
  await page.clock.runFor(2000);
  expect(await num(page, 'time')).toBe(0);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await page.clock.runFor(1200);
  expect(await num(page, 'time')).toBeGreaterThan(0);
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
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await num(page, 'time')).toBe(0);
  await resizeTo(page, 1280, 700);
  await expect(hint(page)).toBeVisible();
  await expectHintClear(page);
  await page.clock.runFor(500);
  expect(await num(page, 'time')).toBe(0);
  await page.screenshot({ path: info.outputPath('hint-laptop-1280x700-ru.png') });
  // 200% text/scale equivalent (683×384 CSS): the short-landscape grid hides
  // the keyboard strip and the labelled touch panel with the same live
  // keycaps teaches the bindings instead — no clipped strip remains.
  await resizeTo(page, 683, 384);
  await expect(hint(page)).toBeHidden();
  await expect(page.locator('[data-input=light]')).toBeVisible();
  await expect(page.locator('[data-input=light]')).toContainText('УДАР');
  await expect(page.locator('[data-input=block]')).toBeVisible();
  await page.clock.runFor(200);
  expect(await num(page, 'time')).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('hint-zoom200-683x384-ru.png') });
  await resizeTo(page, 1366, 768);
  await expect(hint(page)).toBeVisible();
  const timeAtRestore = await num(page, 'time');
  await page.clock.runFor(200);
  expect(await num(page, 'time')).toBeGreaterThan(timeAtRestore);
});

test('a launch whose strip is off screen starts the fight at once (#1008)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the keycap strip is a desktop affordance');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 683, height: 384 });
  await reachFight(page, { renderScale: 0.25 }, true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await expect(hint(page)).toBeHidden();
  await expect(page.locator('[data-input=light]')).toBeVisible();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await num(page, 'time')).toBeGreaterThan(0);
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
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await num(page, 'time')).toBeGreaterThan(0);
});

/** One real exchange, measured at the same instants on each screen. */
for (const [locale, quota] of [['ru', false], ['en', false], ['en', true]] as const) {
  test(`Story keeps the arena and controls still through spin, series and guard (${locale}${quota ? ', save failure' : ''})`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const touch = info.project.name === 'mobile';
    const screens = touch
      ? [[320, 568], [568, 320], [390, 844], [844, 390], [768, 1024]]
      : [[1024, 600], [1366, 768], [1920, 1080], [960, 540], [683, 384]];
    if (touch && !quota) screens.push([422, 195], [640, 280]);
    if (quota) {
      await page.addInitScript(key => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (name, value) {
          if (name === key) throw new DOMException('quota', 'QuotaExceededError');
          write.call(this, name, value);
        };
      }, campaignStorageKey);
    }
    await pinRoundSeed(page);
    await reachFight(page, { renderScale: 0.25, settings: { version: 1, locale, soundEnabled: false } }, true);
    if (quota) await expect(page.locator('#game-save-notice')).toBeVisible();
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

    const frames = async () => {
      const result = [];
      for (const [width, height] of screens) {
        await page.setViewportSize({ width, height });
        const frame = await page.evaluate(() => {
          const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
          const canvas = box('#arena');
          const controls = [...document.querySelectorAll<HTMLElement>('#pause, #controls-hint-close, .attack-controls button, .direction-controls button, [data-input=leadKick], [data-input=rearKick]')]
            .filter(button => button.offsetWidth).map(button => {
              const rect = button.getBoundingClientRect();
              const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
              return { rect, reachable: button.contains(hit) };
            });
          const messages = [...document.querySelectorAll<HTMLElement>('#fight-hint, #guard-state, #player-technique')]
            .filter(label => label.textContent);
          const clear = messages.every((label, index) => {
            const rect = label.getBoundingClientRect();
            const separate = (other: DOMRect) => rect.right <= other.left || rect.left >= other.right ||
              rect.bottom <= other.top || rect.top >= other.bottom;
            const readable = label.id !== 'fight-hint' || parseFloat(getComputedStyle(label).fontSize) >= 16;
            return readable && rect.width && rect.height && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
              separate(canvas) && controls.every(button => separate(button.rect)) &&
              messages.slice(0, index).every(other => separate(other.getBoundingClientRect()));
          });
          const host = document.querySelector('#game-fight')!;
          const notice = document.querySelector('#game-save-notice');
          return { canvas, controls, clear, overflow: host.scrollHeight - host.clientHeight,
            bottom: notice?.getBoundingClientRect().top ?? innerHeight };
        });
        const size = `${width}×${height}`;
        expect(frame.overflow, size).toBeLessThanOrEqual(1);
        expect(frame.canvas.width / frame.canvas.height, size).toBeCloseTo(16 / 9, 2);
        if (!touch && width > 900) expect(frame.canvas.height, size).toBeGreaterThanOrEqual(frame.bottom - 120);
        expect(frame.controls.length, size).toBeGreaterThan(1);
        for (const { rect, reachable } of frame.controls) {
          expect(reachable, size).toBe(true);
          expect(rect.height, size).toBeGreaterThanOrEqual(44);
          expect(rect.width, size).toBeGreaterThanOrEqual(44);
          expect(rect.bottom, size).toBeLessThanOrEqual(frame.bottom);
        }
        expect(frame.clear, size).toBe(true);
        result.push(frame);
      }
      return result;
    };
    const idle = await frames();
    // Start live play before waiting for the first attack.
    if (!touch) await page.keyboard.press('KeyD');
    await waitForWorkerAction(page, 'spin');
    await expect(page.locator('#fight-hint')).toContainText(locale === 'ru' ? 'ДВА УДАРА' : 'TWO STRIKES');
    expect(await frames()).toEqual(idle);
    if (touch) await page.locator('.attack-controls [data-input=light]').tap();
    else await page.keyboard.press('KeyJ');
    // The full four-link series needs the space that guard will reclaim.
    for (const key of ['KeyJ', 'KeyN', 'KeyM']) {
      await page.clock.runFor(32);
      await page.keyboard.press(key);
    }
    await page.clock.runFor(16);
    await expect(arena(page)).toHaveAttribute('data-combo-queue', 'cross,leadKick,rearKick');
    await expect(page.locator('#player-technique')).toContainText('→');
    expect(await frames()).toEqual(idle);
    await page.keyboard.down('KeyL');
    await page.clock.runFor(48);
    await expect(page.locator('#player-technique')).toBeVisible();
    await expect(page.locator('#guard-state')).toHaveAttribute('data-state', 'unavailable');
    expect(await frames()).toEqual(idle);
    await page.clock.runFor(550);
    await expect(page.locator('#guard-state')).toHaveAttribute('data-state', /high|impact/);
    expect(await frames()).toEqual(idle);
    await page.keyboard.up('KeyL');
    await page.locator('#pause').click();
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(page.locator('#resume')).toBeFocused();
    for (const [width, height] of screens) {
      await page.setViewportSize({ width, height });
      expect(await page.locator('#overlay').boundingBox()).toEqual({ x: 0, y: 0, width, height });
      await expect(page.locator('#resume')).toBeInViewport({ ratio: 1 });
    }
    await page.locator('#resume').click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  });
}

test('the Story clock leaves room for the Officer magazine and Bandit can on a phone', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch HUD');
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await openGame(page, { renderScale: 0.25 });
  for (const stage of ['precinct', 'bandit'] as const) {
    for (const locale of ['ru', 'en']) {
      await page.evaluate(({ key, save, locale }) => {
        localStorage.setItem(key, save);
        localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, locale, soundEnabled: false }));
      }, { key: campaignStorageKey, save: encodeCampaign(stage), locale });
      await page.reload();
      await page.locator('#continue').tap();
      await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
      await skipIntro(page);
      await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
      await page.clock.runFor(1800);
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
      const resource = page.locator(stage === 'precinct' ? '#worker-ammo' : '#worker-can-charge');
      await expect(resource).toBeVisible();
      await expect.poll(async () => {
        await page.clock.runFor(120);
        return Number((await page.locator('#player-health').getAttribute('aria-valuenow')));
      }, { timeout: 15_000, intervals: [20] }).toBeLessThan(200);
      for (const [width, height] of [[320, 568], [568, 320], [600, 280], [844, 390], [390, 844], [422, 195]]) {
        await page.setViewportSize({ width, height });
        if (width === 422) {
          for (const seat of ['player', 'worker']) {
            await expect(page.locator(`#${seat}-hp`)).toBeHidden();
            await expect(page.locator(`#${seat}-health`)).toBeInViewport({ ratio: 1 });
          }
          for (const target of [resource, page.locator('.worker-hud strong'), page.locator('#timer')]) {
            await expect(target).toBeInViewport({ ratio: 1 });
          }
          continue;
        }
        for (const seat of ['player', 'worker']) {
          const value = page.locator(`#${seat}-hp`);
          await expect(value).toBeInViewport({ ratio: 1 });
          const current = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
          expect((await value.innerText()).split(' / ')[0]).toBe(current);
          const overlaps = await value.evaluate(el => {
            const r = el.getBoundingClientRect();
            return [...document.querySelectorAll('.hud strong, #timer, .shot-ammo, .can-charge, .guard-track, .guard-meter-label, .health-track')]
              .filter(node => node.getClientRects().length).some(node => {
                const b = node.getBoundingClientRect();
                return r.left < b.right && r.right > b.left && r.top < b.bottom - .5 && r.bottom > b.top + .5;
              });
          });
          expect(overlaps, `${seat} HP at ${width}×${height}`).toBe(false);
        }
        const clearance = await resource.evaluate(node => {
          const box = node.getBoundingClientRect();
          const timer = document.querySelector('#timer')!.getBoundingClientRect();
          const name = document.querySelector('.worker-hud strong')!.getBoundingClientRect();
          return Math.min(box.left - timer.right, name.left - box.right);
        });
        expect(clearance, `${stage} ${locale} at ${width}`).toBeGreaterThan(0);
      }
    }
  }
});

test('long rebound keys wrap within the Story toolbar and keep Pause reachable', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard legend');
  const p1 = { ...DEFAULT_KEYBOARD_P1, left: ['Backspace'], right: ['PageDown'], light: ['NumpadEnter'], block: ['ControlRight'] };
  const settings = { ...reboundSettings(), controls: { keyboard: { p1, p2: DEFAULT_KEYBOARD_P2 } } };
  await reachFight(page, { renderScale: 0.25, settings }, true);
  await page.clock.runFor(1800);
  expect(await hintKeycaps(page)).toEqual({ left: 'Backspace', right: 'PageDown', light: 'Num Enter', block: 'ControlRight' });
  await page.keyboard.press('NumpadEnter');
  await page.clock.runFor(90);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  for (const [width, height] of [[901, 561], [1024, 600], [1366, 768]]) {
    await page.setViewportSize({ width, height });
    await expectHintClear(page);
    const inside = await hint(page).evaluate(node => {
      const bar = node.closest('.toolbar')!.getBoundingClientRect();
      return [...node.querySelectorAll('.controls-hint-item, button')].every(item => {
        const rect = item.getBoundingClientRect();
        return rect.top >= bar.top && rect.bottom <= bar.bottom && rect.left >= bar.left && rect.right <= bar.right;
      });
    });
    expect(inside, `all keycaps and close inside toolbar at ${width}`).toBe(true);
    const pause = await page.locator('#pause').boundingBox();
    await page.locator('#controls-hint-close').click();
    expect(await page.locator('#pause').boundingBox()).toEqual(pause);
    await reopen(page).click();
  }
});
