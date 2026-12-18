import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';

const shots = path.resolve(process.cwd(), '../docs/design/issue-931');
const game = `${harness.previewBase}/game.html?renderScale=0.25&lang=ru`;

const attr = async (page: Page, name: string): Promise<string> => (await page.locator(`[data-${name}]`).first().getAttribute(`data-${name}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));

/**
 * The public Story witness of the shared weighted offensive decision (#931):
 * the real Shopfront Animator fight, through the real host, draws its per-round
 * seed from the host's random source at the live round boundary, so fresh bouts
 * open differently. Each bout here pins one documented seed from the unit-level
 * seed set (`tests/animator-counterplay.test.ts`) through the host's own
 * boundary call — the second one, which seeds the CPU seat — and observes the
 * two most distinct ordinary-input openings: the long-range brick setup and the
 * finite walk-in that closes on foot into the high-kick band. Unrelated
 * Math.random consumers on the page stay on the real source.
 */
async function pinRoundSeed(page: Page, seed: number): Promise<void> {
  await page.addInitScript(seedValue => {
    const real = Math.random.bind(Math);
    let roundCalls = 0;
    Math.random = () => {
      if ((new Error().stack ?? '').includes('roundSeed')) {
        roundCalls += 1;
        if (roundCalls === 2) return seedValue / 4294967296;
      }
      return real();
    };
  }, seed);
}

test('the public Story fight opens differently under two documented seeds with ordinary inputs', async ({ browser }: { browser: Browser }) => {
  test.setTimeout(300_000);
  mkdirSync(shots, { recursive: true });
  const cases = [
    { seed: 7, label: 'brick', expected: 'animatorBrickPocket' },
    { seed: 41, label: 'walk-in', expected: 'animatorHighKick' },
  ];
  for (const { seed, label, expected } of cases) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await context.newPage();
    await pinRoundSeed(page, seed);
    await page.addInitScript(() => localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'animator' })));
    await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({ audio: true, language: 'ru', speed: 1, showHitboxes: false })));
    await page.clock.install({ time: new Date('2026-12-17T09:00:00Z') });
    await page.goto(game);
    await page.clock.pauseAt(new Date('2026-12-17T10:00:00Z'));
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
    await page.locator('#continue').click();
    await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'animator');
    // The cutscene advances on the clock, but under a loaded worker the frames
    // need extra runs: advance until the fight screen replaces it.
    let onFight = false;
    for (let i = 0; i < 40 && !onFight; i++) {
      await page.clock.runFor(scenes.find(scene => scene.id === 'animator')!.duration / 8);
      onFight = await attr(page, 'screen') === 'fight';
    }
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
    await expect(page.locator('body')).toHaveAttribute('data-stage', 'animator');
    await expect(page.locator('body')).toHaveAttribute('data-arena', 'shopfront');
    await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'animator');
    let fighting = false;
    for (let i = 0; i < 400 && !fighting; i++) {
      await page.clock.runFor(10);
      fighting = await attr(page, 'phase') === 'fighting';
    }
    expect(fighting, 'the Story fight reaches the fighting phase').toBe(true);
    await page.screenshot({ path: path.join(shots, `story-opening-${label}-spawn-1366x768-ru.png`) });
    let seen = '';
    const startX = await num(page, 'worker-x');
    for (let i = 0; i < 600 && seen === ''; i++) {
      await page.clock.runFor(10);
      seen = await attr(page, 'worker-action');
    }
    expect(seen, `seed ${seed} draws the ${label} opening`).toBe(expected);
    if (label === 'walk-in') {
      // The committed approach is visible movement before the first attack: the
      // CPU closes on foot into the high-kick band instead of drawing an opener.
      let moved = false;
      for (let i = 0; i < 60 && !moved; i++) {
        await page.clock.runFor(20);
        await page.screenshot({ path: path.join(shots, `story-opening-${label}-approach-1366x768-ru.png`) });
        moved = Math.abs(await num(page, 'worker-x') - startX) > 50;
      }
      expect(moved, 'the walk-in approach visibly closes on foot').toBe(true);
      let attack = '';
      for (let i = 0; i < 200 && attack === ''; i++) {
        await page.clock.runFor(10);
        attack = await attr(page, 'worker-action');
      }
      expect(attack, 'the walk-in ends in the high-kick band').toBe(expected);
    }
    await page.clock.runFor(140);
    await page.screenshot({ path: path.join(shots, `story-opening-${label}-first-attack-1366x768-ru.png`) });
    await context.close();
  }
});
