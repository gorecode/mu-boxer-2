import { expect, test, type Page } from '@playwright/test';
import { BASE_PATH, harness } from '../browser-harness.ts';
import { FightSession } from '../src/fight/model.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { FightReplayRecorder, LOCAL_BUILD, serializeFightReplay } from '../src/fight/replay.ts';

/**
 * The masthead wordmark is the canonical Home on every published page. These
 * tests click the real link on each built entry and check that it lands on the
 * game menu under the deployment base, without a legacy `#scene=` bounce.
 */

type Entry = {
  name: string;
  open: string;
  /** Expected query on the menu URL; the practice link keeps its focused item. */
  search?: string;
};

const entries: Entry[] = [
  { name: 'scenes deep scene', open: './scenes.html#scene=worker&t=0' },
  { name: 'scenes compact film', open: './scenes.html?view=compact#scene=film&t=12' },
  { name: 'standalone fight', open: './fight.html' },
  { name: 'practice from the menu', open: './practice.html?from=menu', search: '?focus=practice' },
  { name: 'practice from the fight', open: './practice.html?from=fight', search: '?focus=practice' },
  { name: 'animation viewer', open: './animations.html' },
  { name: 'camera lab with a query', open: './camera-lab.html?scenario=strikes' },
  { name: 'lighting lab', open: './lighting-lab.html' },
  { name: 'getup lab', open: './getup-lab.html' },
  { name: 'replay', open: './replay.html' },
];

const homePath = `${BASE_PATH}/index.html`;

/** The recording accepts the current build id, exactly like an exported file. */
function localReplay(): Buffer {
  const build = process.env.GITHUB_SHA || LOCAL_BUILD;
  const session = new FightSession('street', false);
  const recorder = new FightReplayRecorder(
    { difficulty: 'street', training: false, dummy: session.state.training.dummy, build },
    session.profile(),
  );
  session.start();
  recorder.transition('start');
  const idle: FightInput = {
    held: { left: false, right: false, down: false, up: false, block: false },
    events: [],
    jump: false,
    dodge: false,
  };
  for (let step = 0; step < 200; step++) {
    session.stepFrame(idle);
    recorder.record(session.state, idle);
  }
  session.pause();
  recorder.transition('pause');
  return Buffer.from(serializeFightReplay(recorder.snapshot(session.state, session.profile())));
}

async function expectMenu(page: Page, search = ''): Promise<void> {
  await page.waitForURL((url) => url.pathname === homePath && url.search === search && url.hash === '');
  const url = new URL(page.url());
  expect(url.origin, 'Home stays on the preview origin or Pages host').toBe(harness.previewOrigin);
  expect(url.pathname, 'Home is the game menu page under the deployment base').toBe(homePath);
  expect(url.search, 'Home carries no route query except the practice focus entry').toBe(search);
  expect(url.hash, 'Home never carries a #scene= hash into the legacy viewer redirect').toBe('');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#new-game')).toBeVisible();
  await expect(page.locator('#new-game')).toHaveText('Начать игру');
  await expect(page.locator('#game-scene')).toHaveCount(0);
  await page.waitForTimeout(150);
  expect(new URL(page.url()).pathname, 'the menu must not bounce back to scenes').toBe(homePath);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
}

async function openEntry(page: Page, entry: Entry): Promise<void> {
  await page.goto(entry.open);
  const wordmark = page.locator('header.masthead a.wordmark');
  await expect(wordmark, 'every published entry has the masthead wordmark').toBeVisible();
  const href = await wordmark.getAttribute('href');
  if (!href) throw new Error('the wordmark has no href');
  expect(href, 'the wordmark is a link, not a hash or script placeholder').not.toBe('#');
  expect(href, 'Home stays a relative link, not an absolute site root').toMatch(/^\.\/index\.html(\?focus=practice)?$/);
  expect(href, 'the wordmark link carries no scene hash').not.toContain('#');
  expect(await page.locator('a[href="#"], a[href^="javascript:"]').count(), 'no dead Home placeholders').toBe(0);
}

test.describe('wordmark Home', () => {
  for (const entry of entries) {
    test(`${entry.name}: the wordmark opens the game menu`, async ({ page }, info) => {
      test.skip(info.project.name === 'mobile', 'desktop route matrix; touch and keyboard are separate tests');
      await openEntry(page, entry);
      if (entry.name === 'replay') {
        await page.locator('#replay-file').setInputFiles({
          name: 'local-fight.json',
          mimeType: 'application/json',
          buffer: localReplay(),
        });
        await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
        await expect(page.locator('#replay-play')).toBeEnabled();
      }
      await page.locator('header.masthead a.wordmark').click();
      await expectMenu(page, entry.search);
      if (entry.search === '?focus=practice') {
        await expect(page.locator('#practice'), 'the practice entry keeps its menu item focused').toBeFocused();
      }
    });
  }
});

test('leaving a deep scene through the wordmark unloads the player and closes its audio', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop lifecycle');
  await page.addInitScript(() => {
    const tracked = window as unknown as Window & { __navAudio?: AudioContext[] };
    tracked.__navAudio = [];
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor() {
        super();
        tracked.__navAudio!.push(this);
      }
    };
    const close = Native.prototype.close;
    Native.prototype.close = function () {
      sessionStorage.setItem('nav-home-audio-closed', '1');
      return close.call(this);
    };
    addEventListener('pagehide', () => sessionStorage.setItem('nav-home-pagehide', '1'));
  });
  await page.goto('./scenes.html#scene=worker&t=0');
  await page.getByRole('button', { name: 'Смотреть сцену', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const tracked = window as unknown as Window & { __navAudio?: AudioContext[] };
    return tracked.__navAudio?.[0]?.state ?? 'missing';
  })).toBe('running');
  expect(await page.evaluate(() => sessionStorage.getItem('nav-home-audio-closed'))).toBeNull();

  await page.locator('header.masthead a.wordmark').click();
  await expectMenu(page);
  expect(await page.evaluate(() => sessionStorage.getItem('nav-home-pagehide')), 'the old document received pagehide').toBe('1');
  expect(await page.evaluate(() => sessionStorage.getItem('nav-home-audio-closed')), 'the player closed its audio context').toBe('1');
});

test('keyboard activates the wordmark with a visible focus ring', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await page.goto('./scenes.html#scene=worker&t=0');
  await page.keyboard.press('Tab');
  const wordmark = page.locator('header.masthead a.wordmark');
  await expect(wordmark).toBeFocused();
  const outline = await wordmark.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
  });
  expect(outline.style).not.toBe('none');
  expect(outline.width).toBeGreaterThanOrEqual(2);
  await page.keyboard.press('Enter');
  await expectMenu(page);
});

test.describe('touch input', () => {
  test.use({ hasTouch: true });

  test('a tap on the wordmark opens the game menu from a lab query', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openEntry(page, entries.find((entry) => entry.name === 'camera lab with a query')!);
    await page.locator('header.masthead a.wordmark').tap();
    await expectMenu(page);
  });
});

test('the game root and game page are the menu itself, with no dead Home link', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route check');
  for (const open of ['./', './game.html']) {
    await page.goto(open);
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
    await expect(page.locator('#new-game')).toBeVisible();
    await expect(page.locator('header.masthead a.wordmark')).toHaveCount(0);
    expect(await page.locator('a[href="#"], a[href^="javascript:"]').count()).toBe(0);
    // The intro route has no masthead either; it must not grow a dead Home link.
    await page.locator('#backstory').click();
    await expect(page.locator('body')).not.toHaveAttribute('data-screen', 'menu');
    expect(await page.locator('a[href="#"], a[href^="javascript:"]').count()).toBe(0);
  }
});
