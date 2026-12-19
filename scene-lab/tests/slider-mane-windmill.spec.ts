import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The Slider's Mane Windmill on the real routes (#977): the DEV fight stand
 * starts the registered clip from the double-forward taps + Heavy on the real
 * keyboard, three forward lashes resolve three distinct contacts at game scale
 * while the boots stay planted, and a beyond-reach start whiffs the early
 * windows. The Animation Viewer lists the exact clip in both sides. CPU
 * selection of the same action is #978; the mirrored seat rides the
 * fixed-step model tests.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-977');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const hp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));

async function load(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-19T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('slider');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-19T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 200 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

/** One real keyboard chord: two forward taps inside the shared window, then Heavy. */
async function chord(page: Page, forward: string): Promise<void> {
  await page.keyboard.down(forward);
  await page.clock.runFor(50);
  await page.keyboard.up(forward);
  await page.clock.runFor(40);
  await page.keyboard.down(forward);
  await page.clock.runFor(20);
  await page.keyboard.press('KeyK');
  await page.clock.runFor(20);
  await page.keyboard.up(forward);
}

async function waitAction(page: Page, kind: string): Promise<void> {
  for (let i = 0; i < 40 && (await attr(page, 'player-action')) !== kind; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), `the chord starts ${kind}`).toBe(kind);
}

async function recover(page: Page): Promise<void> {
  for (let i = 0; i < 300 && ((await attr(page, 'player-action')) !== ''
    || (await attr(page, 'player-cel')) === 'active'); i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the finite series recovers').toBe('');
}

test('the Animation Viewer renders the registered windmill clip in both sides', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer route with canvas evidence');
  test.setTimeout(180_000);
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const viewer = page.locator('#viewer-canvas');
  await page.goto(`${origin}/animations.html?char=slider&id=sliderManeWindmill&out=hit`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderManeWindmill');
  await expect(viewer).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  if (!(await page.locator('#viewer-settings').evaluate(node => (node as HTMLDetailsElement).open))) {
    await page.locator('#viewer-settings summary').click();
  }
  await page.locator('#viewer-speed').selectOption('0.25');
  if (await page.locator('#viewer-loop').isChecked()) await page.locator('#viewer-loop').uncheck();
  await page.locator('#viewer-restart').click();
  await expect(viewer).toHaveAttribute('data-sprite', 'sliderManeWindmill-0', { timeout: 10_000 });
  if ((await viewer.getAttribute('data-playing')) === 'true') await page.locator('#viewer-play').click();
  await expect(viewer).toHaveAttribute('data-playing', 'false');
  // The downward pass (0), the backswing (1) and the forward lash (2) of one cycle.
  for (const cel of ['sliderManeWindmill-1', 'sliderManeWindmill-2']) {
    for (let i = 0; i < 12 && (await viewer.getAttribute('data-sprite')) !== cel; i++) {
      await page.locator('#viewer-forward').click();
    }
    await expect(viewer).toHaveAttribute('data-sprite', cel);
  }
  await page.screenshot({ path: path.join(shots, 'viewer-mane-windmill-lash.png'), fullPage: false });
  await page.locator('#viewer-side').click();
  await expect(viewer).toHaveAttribute('data-side', '-1');
  await expect(viewer).toHaveAttribute('data-sprite', 'sliderManeWindmill-2');
  await page.screenshot({ path: path.join(shots, 'viewer-mane-windmill-lash-left.png'), fullPage: false });
  expect(errors).toEqual([]);
});

test('three real chords land three distinct lashes and a beyond-reach start whiffs', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(240_000);
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await load(page);
  await launch(page);
  // The beyond-reach start: from the spawn distance the early lashes whiff
  // while the Boxer walks in, so a later window still lands — one filmed
  // sequence where a swing misses.
  const spawn = await gap(page);
  expect(spawn, 'the filmed whiff starts beyond the lash reach').toBeGreaterThan(500);
  const untouched = await hp(page);
  await chord(page, 'KeyD');
  await waitAction(page, 'sliderManeWindmill');
  await page.clock.runFor(420);
  await page.screenshot({ path: path.join(shots, 'fight-mane-windmill-whiff.png'), fullPage: false });
  await recover(page);
  expect(untouched - await hp(page), 'the whiffed start never lands the full series').toBeLessThan(27);

  // The in-range record: the real chord at game scale, one screenshot per lash.
  await walkTo(page, 300, 'KeyD');
  const before = await hp(page);
  await chord(page, 'KeyD');
  await waitAction(page, 'sliderManeWindmill');
  const lashes: Array<[string, number]> = [['first', 340], ['second', 640], ['third', 930]];
  let elapsed = 0;
  for (const [name, at] of lashes) {
    await page.clock.runFor(at - elapsed);
    elapsed = at;
    await page.screenshot({ path: path.join(shots, `fight-mane-windmill-${name}-lash.png`), fullPage: false });
  }
  for (let i = 0; i < 60 && (await attr(page, 'player-cel')) !== 'recovery'; i++) await page.clock.runFor(20);
  await page.screenshot({ path: path.join(shots, 'fight-mane-windmill-settle.png'), fullPage: false });
  await recover(page);
  expect(await hp(page), 'the three lashes carry three lash damages').toBe(before - 27);
  expect(await attr(page, 'player-facing'), 'the boots never turned mid-series').toBe('1');
  expect(errors).toEqual([]);
});

