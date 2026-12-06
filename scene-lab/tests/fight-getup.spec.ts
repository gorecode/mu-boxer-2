import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';

// The adopted getup is exercised through the ordinary hosts, not the lab fixture:
// a real Worker knockdown, a held screen-down, a release and the forced limit.
const REDUCED = '?renderScale=0.25';
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const duration = (id: string): number => scenes.find((scene) => scene.id === id)!.duration;

async function loadFight(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-02T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  return errors;
}

/** Runs the fake clock in short chunks until the predicate holds; the AI needs fight time to act. */
async function waitFor(page: Page, predicate: () => Promise<boolean>, seconds = 30): Promise<boolean> {
  for (let elapsed = 0; elapsed < seconds * 10; elapsed++) {
    if (await predicate()) return true;
    await page.clock.runFor(100);
  }
  return predicate();
}

test('fight.html: a real knockdown delays on held down, pause freezes it, release and the limit rise', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = await loadFight(page);
  await expect(arena(page)).toHaveAttribute('data-getup-policy', '0.5/0.8/0.25');

  await page.keyboard.down('s');
  expect(await waitFor(page, async () => (await attr(page, 'player-reaction')) === 'down'), 'the Worker knocks the hero down').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('fight-getup-down.png') });
  expect(await waitFor(page, async () => (await attr(page, 'player-getup')) === 'delay', 5), 'the held down turns the wake-up into the delay').toBe(true);
  expect(Number(await attr(page, 'getup-deadline'))).toBeGreaterThan(.2);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('fight-getup-delay.png') });

  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  const frozenTime = await attr(page, 'time'), frozenDeadline = await attr(page, 'getup-deadline');
  await page.clock.runFor(1500);
  expect(await attr(page, 'time')).toBe(frozenTime);
  expect(await attr(page, 'getup-deadline')).toBe(frozenDeadline);
  await page.locator('#resume').click();
  expect(await attr(page, 'player-getup')).toBe('delay');
  await page.keyboard.up('s');
  expect(await waitFor(page, async () => (await attr(page, 'player-getup')) === 'getup', 2), 'release starts the rise').toBe(true);
  expect(Number(await attr(page, 'getup-progress'))).toBeGreaterThanOrEqual(0);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('fight-getup-rise.png') });
  expect(await waitFor(page, async () => (await attr(page, 'player-getup')) === '' && (await attr(page, 'player-reaction')) === '', 2), 'the rise ends with control').toBe(true);

  // A second knockdown: keep holding down and the limit forces the rise without a release.
  await page.keyboard.down('s');
  expect(await waitFor(page, async () => (await attr(page, 'player-getup')) === 'delay'), 'the next knockdown delays again').toBe(true);
  expect(await waitFor(page, async () => (await attr(page, 'player-getup')) === 'getup', 2), 'the limit forces the rise while down is held').toBe(true);
  await page.keyboard.up('s');

  // Holding down through the final fall never delays the K.O. sequence.
  await page.keyboard.down('s');
  const ending = await waitFor(page, async () => (await attr(page, 'phase')) === 'ending', 90);
  expect(ending, 'the AI finishes the match').toBe(true);
  expect(await attr(page, 'player-getup')).toBe('');
  const loss = await waitFor(page, async () => (await attr(page, 'phase')) === 'loss', 10);
  await page.keyboard.up('s');
  expect(loss, 'the ending reaches the result while down is still held').toBe(true);
  expect(await attr(page, 'player-getup')).toBe('');
  expect(errors).toEqual([]);
});

test('the embedded game host takes the same adopted policy and the down hold works there', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop host route');
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  await page.goto('./game.html');
  await page.clock.pauseAt(new Date('2026-12-02T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await skipIntro(page);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'prologue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(3000);
  await page.clock.runFor(duration('prologue') + 500);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-getup-policy', '0.5/0.8/0.25');

  await page.keyboard.down('s');
  expect(await waitFor(page, async () => (await attr(page, 'player-reaction')) === 'down'), 'the embedded Worker knocks the hero down').toBe(true);
  expect(await waitFor(page, async () => (await attr(page, 'player-getup')) === 'delay', 5), 'the embedded host delays on the held down').toBe(true);
  await page.keyboard.up('s');
  expect(await waitFor(page, async () => (await attr(page, 'player-getup')) === 'getup', 2), 'release rises in the game host').toBe(true);
  expect(await waitFor(page, async () => (await attr(page, 'player-getup')) === '' && (await attr(page, 'player-reaction')) === '', 2), 'the game host returns control').toBe(true);
  expect(errors).toEqual([]);
});
