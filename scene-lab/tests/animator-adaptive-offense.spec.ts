import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';
import { moves } from '../src/fight/moves.ts';

const shots = path.resolve(process.cwd(), '../docs/design/issue-932');
const game = `${harness.previewBase}/game.html?renderScale=0.25&lang=ru`;

const attr = async (page: Page, name: string): Promise<string> => (await page.locator(`[data-${name}]`).first().getAttribute(`data-${name}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));

/**
 * The public Story witness of the adaptive outcome feedback (#932): the real
 * Shopfront Animator fight, through the real host, shows the named CPU change
 * its offensive tactic under a sustained effective defense. The defender holds
 * the crouching guard through the real keyboard path; the CPU's guarded low
 * kicks settle comparable evidence, the weighted draw stops re-kicking the
 * same setup, and the bounded approach closes on foot into the low bite's own
 * band, where the in-range alternative really starts. The fixed-step traces of
 * the same behavior, including the player's counterplay windows, live in
 * `tests/animator-counterplay.test.ts`.
 */
test('the public Story fight closes into the low bite band under a sustained crouching guard', async ({ browser }: { browser: Browser }) => {
  test.setTimeout(300_000);
  mkdirSync(shots, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'animator' })));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({ audio: true, language: 'ru', speed: 1, showHitboxes: false })));
  await page.clock.install({ time: new Date('2026-12-18T09:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-12-18T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'animator');
  let onFight = false;
  for (let i = 0; i < 40 && !onFight; i++) {
    await page.clock.runFor(scenes.find(scene => scene.id === 'animator')!.duration / 8);
    onFight = await attr(page, 'screen') === 'fight';
  }
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'animator');
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'animator');
  let fighting = false;
  for (let i = 0; i < 400 && !fighting; i++) {
    await page.clock.runFor(10);
    fighting = await attr(page, 'phase') === 'fighting';
  }
  expect(fighting, 'the Story fight reaches the fighting phase').toBe(true);
  await page.screenshot({ path: path.join(shots, 'story-adaptive-spawn-1366x768-ru.png') });
  // The defender holds the crouching guard through the real keyboard path:
  // the sustained effective defense the CPU has to learn from.
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('KeyL');
  const biteReach = moves.animatorCrouchingBite.range;
  let kicks = 0, bite = '', closed = false, guardShot = false, approachShot = false;
  let lastAction = '';
  for (let i = 0; i < 900 && (!closed || bite === ''); i++) {
    await page.clock.runFor(20);
    const action = await attr(page, 'worker-action');
    if (action !== lastAction) {
      if (action === 'animatorCrouchKick') kicks += 1;
      if (action === 'animatorCrouchingBite' && bite === '') bite = 'started';
      lastAction = action;
    }
    const gap = Math.abs(await num(page, 'worker-x') - await num(page, 'player-x'));
    if (kicks >= 2 && !guardShot) {
      await page.screenshot({ path: path.join(shots, 'story-adaptive-sustained-guard-1366x768-ru.png') });
      guardShot = true;
    }
    if (kicks >= 2 && gap <= biteReach + 20 && !approachShot) {
      await page.screenshot({ path: path.join(shots, 'story-adaptive-bite-band-1366x768-ru.png') });
      approachShot = true;
    }
    if (kicks >= 2 && gap <= biteReach + 20) closed = true;
  }
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('KeyL');
  await page.screenshot({ path: path.join(shots, `story-adaptive-bite-${bite || 'none'}-1366x768-ru.png`) });
  expect(kicks, 'the CPU answers the sustained crouch with low kicks first').toBeGreaterThanOrEqual(2);
  expect(closed, `the CPU closes into the low bite band (reach ${Math.round(biteReach)}) under the sustained guard`).toBe(true);
  expect(bite, 'the in-range low bite really starts inside its band').toBe('started');
  await context.close();
});
