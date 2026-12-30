import { pinRoundSeed } from './round-seed.ts';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The named `slider` CPU policy picks the Normie Nightmare scream on the real
 * fight canvas (#971): the DEV stand runs seat p2 under the production policy,
 * a human walk-in from beyond the band is caught by the wave, the release
 * staggers the player for the registered damage, and the reuse pause keeps the
 * seat quiet afterwards. The model witnesses cover both seats; this record is
 * the Chromium canvas evidence of the same production choice.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-971');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hp = async (page: Page): Promise<number> => Number(await page.locator('#player-health').getAttribute('aria-valuenow'));

async function load(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-19T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.locator('#lineup-p1').selectOption('boxer');
  await page.locator('#lineup-p2').selectOption('slider');
  await page.clock.pauseAt(new Date('2026-12-19T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

test('the DEV CPU Slider catches a human walk-in with the scream on the fight canvas', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await pinRoundSeed(page);
  await load(page);
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'slider');

  // The human advances from beyond the wave band; the production policy claims
  // the grounded advance at band entry.
  const before = await hp(page);
  expect(await gap(page), 'the stand stages the seats beyond the wave band').toBeGreaterThan(516);
  await page.keyboard.down('KeyD');
  let started = false;
  for (let i = 0; i < 120 && !started; i++) {
    await page.clock.runFor(20);
    started = (await attr(page, 'worker-action')) === 'sliderScream';
  }
  expect(started, 'the CPU Slider starts the scream against the advance').toBe(true);
  expect(Number(await attr(page, 'worker-x')) === Number(await attr(page, 'player-x')), 'the seats stay apart').toBe(false);
  await page.keyboard.up('KeyD');

  // The standing windup, the release and the wave: the registered beats.
  for (let i = 0; i < 40 && (await attr(page, 'worker-cel')) !== 'active'; i++) await page.clock.runFor(10);
  await page.screenshot({ path: path.join(shots(), 'cpu-scream-release.png'), fullPage: false });
  for (let i = 0; i < 240 && await hp(page) === before; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the wave staggers the advancing player for the registered damage').toBe(before - 12);
  await page.screenshot({ path: path.join(shots(), 'cpu-scream-stagger.png'), fullPage: false });
  for (let i = 0; i < 160 && (await attr(page, 'worker-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'worker-action'), 'the scream recovers').toBe('');

  // The reuse pause: the committed wave cannot repeat inside the charged yield.
  let repeated = false;
  for (let i = 0; i * 20 < 1500; i++) {
    await page.clock.runFor(20);
    repeated ||= (await attr(page, 'worker-action')) !== '';
  }
  expect(repeated, 'no committed option repeats inside the reuse pause').toBe(false);
  await page.screenshot({ path: path.join(shots(), 'cpu-scream-pause.png'), fullPage: false });
  expect(errors).toEqual([]);
});
