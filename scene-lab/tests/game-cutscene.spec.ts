import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { sceneImages } from '../src/scene.ts';
import { stageById } from '../src/game/route.ts';
import { PLAYER_ART_LOAD_TIMEOUT_MS } from '../src/player/store.ts';
import { harness } from '../browser-harness.ts';

/** The fixture lives in the dev server only. */
const fixture = harness.devUrl('/tests/fixtures/cutscene.html');
const scene = (id: string) => scenes.find((item) => item.id === id)!;
const cue = (id: string, cueId: string) => scene(id).cues.find((item) => item.id === cueId)!;
const startOf = (id: string, cueId: string) => cue(id, cueId).start;

type AudioWindow = Window & { audioContexts: AudioContext[] };
async function trackAudio(page: Page) {
  await page.addInitScript(() => {
    const browser = window as unknown as AudioWindow;
    browser.audioContexts = [];
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor() {
        super();
        browser.audioContexts.push(this);
      }
    };
  });
}
const audioStates = (page: Page) =>
  page.evaluate(() => (window as unknown as AudioWindow).audioContexts.map((context) => context.state));

/** Pauses the page clock, mutes the shared sound setting and opens a new run from the menu. */
async function newRun(page: Page) {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(fixture);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#sound').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await expect(page.locator('body')).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
}

test('intro: skip works while loading and while playing, reaches the menu once and closes audio; stand tooling stays out of the game', async ({ page }) => {
  await trackAudio(page);
  const held: Parameters<Parameters<Page['route']>[1]>[0][] = [];
  await page.route('**/art/*.webp', (route) => { held.push(route); });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(fixture);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  const cutscene = page.locator('#game-scene');
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-screen', 'menu');
  await page.locator('#backstory').click();
  await expect(body).toHaveAttribute('data-screen', 'intro');
  await expect(body).toHaveAttribute('data-context', 'backstory');
  await expect(cutscene).toHaveAttribute('data-scene', 'intro');
  await expect(cutscene).toHaveAttribute('data-load', 'loading');
  await expect(page.getByRole('status').filter({ hasText: 'Загрузка иллюстраций…' })).toBeVisible();
  await expect(page.locator('#start-intro')).toHaveCount(0);
  await expect(page.locator('#skip-intro')).toHaveCount(0);
  await expect(page.locator('#cutscene-next')).toHaveCount(0);
  await expect(page.locator('#frame-counter')).toBeHidden();
  await expect(page.locator('#cues, #mode-select, #scene-select, #scrub, #start')).toHaveCount(0);
  await expect(page.locator('#resolve')).toBeHidden();
  await expect(page.locator('#fight-note')).toBeHidden();
  await skipIntro(page);
  await expect(body).toHaveAttribute('data-screen', 'menu');
  await expect(cutscene).toHaveCount(0);
  for (const route of held) await route.abort().catch(() => {});
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(body).toHaveAttribute('data-screen', 'menu');

  await page.locator('#backstory').click();
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  expect(await page.locator('#story-intro').textContent()).toBe(scene('intro').intro?.title);
  await page.clock.runFor(2000);
  await expect(page.locator('#caption-typed')).toContainText('Когда-то');
  await expect.poll(() => audioStates(page)).toEqual(['running']);
  await skipIntro(page);
  await expect(body).toHaveAttribute('data-screen', 'menu');
  await expect(cutscene).toHaveCount(0);
  await expect.poll(() => audioStates(page)).toEqual(['closed']);
  await page.locator('#backstory').click();
  await expect(cutscene).toHaveAttribute('data-scene', 'intro');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await expect(body).toHaveAttribute('data-screen', 'intro');

  // The other context plays the same intro but continues into the prologue.
  await skipIntro(page);
  await page.locator('#new-game').click();
  await expect(body).toHaveAttribute('data-context', 'new-game');
  await expect(cutscene).toHaveAttribute('data-scene', 'intro');
  await skipIntro(page);
  await expect(body).toHaveAttribute('data-screen', 'cutscene');
  await expect(body).toHaveAttribute('data-stage', 'prologue');
});

test('a story scene starts by itself, plays to its last frame once and hands over to the next chapter only', async ({ page }) => {
  const held: Parameters<Parameters<Page['route']>[1]>[0][] = [];
  await page.route('**/art/*.webp', (route) => { held.push(route); });
  await newRun(page);
  const cutscene = page.locator('#game-scene');
  const body = page.locator('body');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'loading');
  await expect(page.locator('#start-overlay')).toBeVisible();
  await expect(page.locator('#story-intro')).toHaveText(scene('prologue').intro?.title ?? scene('prologue').title);
  await expect(page.getByRole('status').filter({ hasText: 'Загрузка иллюстраций…' })).toBeVisible();
  await expect(cutscene).toHaveAttribute('data-playing', 'false');
  await expect(page.locator('#start')).toHaveCount(0);
  for (const route of held) await route.continue().catch(() => {});
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await expect(body).toHaveAttribute('data-load', 'ready');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('#start-overlay')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.clock.runFor(scene('prologue').duration + 500);
  await expect(body).toHaveAttribute('data-screen', 'cutscene');
  await expect(body).toHaveAttribute('data-stage', 'worker');
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await page.clock.runFor(1000);
  await expect(body).toHaveAttribute('data-stage', 'worker');
  await expect(body).toHaveAttribute('data-screen', 'cutscene');
});

test('focus loss and a hidden tab pause a story scene through the flow; returning continues from the same frame; the versus card is not the end', async ({ page }) => {
  await newRun(page);
  const cutscene = page.locator('#game-scene');
  const body = page.locator('body');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.locator('#fixture-end-scene').click();
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('#frame-counter')).toBeHidden();
  await expect(page.locator('#cues, #mode-select, #scene-select, #scrub')).toHaveCount(0);
  const time = async () => Number(await cutscene.getAttribute('data-time'));

  await page.clock.runFor(3000);
  const before = await time();
  expect(before).toBeGreaterThanOrEqual(2900);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(body).toHaveAttribute('data-paused', 'true');
  await expect(cutscene).toHaveAttribute('data-playing', 'false');
  await expect(page.locator('#paused-mark')).toBeVisible();
  await page.clock.runFor(5000);
  expect(await time()).toBe(before);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(body).toHaveAttribute('data-paused', 'false');
  await page.clock.runFor(500);
  const resumed = await time();
  expect(resumed).toBeGreaterThanOrEqual(before + 450);
  expect(resumed).toBeLessThan(before + 1000);
  await expect(page.locator('#paused-mark')).toBeHidden();

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(body).toHaveAttribute('data-paused', 'true');
  await page.clock.runFor(4000);
  expect(await time()).toBe(resumed);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(body).toHaveAttribute('data-paused', 'false');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');

  const fight = scene('worker').cues.find((item) => item.fight)!;
  await page.clock.runFor(fight.start + 200 - resumed);
  await expect(page.locator('#fight')).toBeVisible();
  await expect(page.locator('#opponent')).toHaveText('РАБОЧЕГО');
  await expect(page.locator('#resolve')).toBeHidden();
  await expect(page.locator('#fight-note')).toBeHidden();
  await expect(body).toHaveAttribute('data-stage', 'worker');
  await page.clock.runFor(scene('worker').duration - fight.start + 600);
  await expect(body).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('#fight-stub')).toContainText('Рабочий');
});

test('a missing illustration reaches the shell without finishing the chapter; retry reloads it and the menu stays reachable', async ({ page }) => {
  await page.goto(fixture);
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-screen', 'menu');
  const cutscene = page.locator('#game-scene');
  const fileName = (id: string) => sceneImages(scene(id))[0].split('/').pop()!;
  await page.route(`**/${fileName('prologue')}`, (route) => route.abort());
  await page.locator('#new-game').click();
  await expect(body).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'error');
  await expect(body).toHaveAttribute('data-load', 'error');
  await expect(body).toHaveAttribute('data-screen', 'cutscene');
  await expect(body).toHaveAttribute('data-stage', 'prologue');
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить иллюстрацию.');
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#quit')).toBeVisible();
  const token = Number(await body.getAttribute('data-token'));
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.locator('#retry').click();
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await expect(body).toHaveAttribute('data-token', String(token + 1));
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('#retry')).toHaveCount(0);

  await page.route(`**/${fileName('worker')}`, (route) => route.abort());
  await page.locator('#fixture-end-scene').click();
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'error');
  await page.locator('#quit').click();
  await expect(body).toHaveAttribute('data-screen', 'menu');
  await expect(cutscene).toHaveCount(0);
});

test('art that never arrives hits the deadline into recovery; retry loads it and the scene plays on', async ({ page }) => {
  const held: Parameters<Parameters<Page['route']>[1]>[0][] = [];
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.route('**/art/*.webp', (route) => { held.push(route); });
  await page.goto(fixture);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#new-game').click();
  await expect(page.locator('body')).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  const body = page.locator('body');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'loading');
  await expect(page.getByRole('status').filter({ hasText: 'Загрузка иллюстраций…' })).toBeVisible();
  await page.clock.runFor(PLAYER_ART_LOAD_TIMEOUT_MS + 100);
  await expect(cutscene).toHaveAttribute('data-load', 'error');
  await expect(body).toHaveAttribute('data-load', 'error');
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить иллюстрацию.');
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#quit')).toBeVisible();
  await expect(cutscene).toHaveAttribute('data-playing', 'false');
  // The failed attempt must not start later on its own.
  await page.clock.runFor(5000);
  await expect(cutscene).toHaveAttribute('data-load', 'error');
  await expect(body).toHaveAttribute('data-screen', 'cutscene');
  await expect(body).toHaveAttribute('data-stage', 'prologue');
  for (const route of held) await route.abort().catch(() => {});
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.locator('#retry').click();
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await page.clock.runFor(scene('prologue').duration + 500);
  await expect(body).toHaveAttribute('data-stage', 'worker');
});

test('the epilogue keeps «За ВСЁ» → siren → fade → «КОНЕЦ» with its blackout, completes the run once and never loops', async ({ page }) => {
  test.setTimeout(90_000);
  await newRun(page);
  const cutscene = page.locator('#game-scene');
  const body = page.locator('body');
  const ready = async (id: string) => {
    await expect(cutscene).toHaveAttribute('data-scene', id);
    await expect(cutscene).toHaveAttribute('data-load', 'ready');
  };
  await ready('prologue');
  await page.locator('#fixture-end-scene').click();
  await ready('worker');
  await page.locator('#fixture-end-scene').click();
  await expect(body).toHaveAttribute('data-screen', 'fight');
  await page.locator('#fight-win').click();
  await ready('precinct');
  await page.locator('#fixture-end-scene').click();
  await expect(body).toHaveAttribute('data-screen', 'fight');
  await expect(body).toHaveAttribute('data-stage', 'precinct');
  await page.locator('#fight-win').click();
  for (const stage of ['animator', 'slider', 'service', 'queue', 'bandit'] as const) {
    await ready(stage);
    await page.locator('#fixture-end-scene').click();
    await expect(body).toHaveAttribute('data-screen', 'fight');
    await expect(body).toHaveAttribute('data-stage', stage);
    await expect(page.locator('#fight-stub')).toContainText(stageById(stage).encounter!.opponent);
    await page.locator('#fight-win').click();
  }
  await ready('epilogue');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  let played = 0;
  const playTo = async (time: number) => {
    await page.clock.runFor(time - played);
    played = time;
  };
  await playTo(startOf('epilogue', 'everything') + 1000);
  await expect(page.locator('#caption-typed')).toHaveText('За ВСЁ.');
  await expect(page.locator('#title-card')).toBeHidden();
  await playTo(startOf('epilogue', 'siren') + 450);
  await expect(page.locator('#subtitle')).toBeHidden();
  await expect(page.locator('#scene-blackout')).toHaveCSS('opacity', '0');
  await playTo(startOf('epilogue', 'fade') + 850);
  const opacity = Number(await page.locator('#scene-blackout').evaluate((el) => el.style.opacity));
  expect(opacity).toBeGreaterThan(.45);
  expect(opacity).toBeLessThan(.55);
  await expect(page.locator('#title-card')).toBeHidden();
  await playTo(startOf('epilogue', 'end') + 600);
  await expect(page.locator('#title-card')).toBeVisible();
  await expect(page.locator('#title-card-title')).toHaveText('КОНЕЦ');
  await expect(page.locator('#scene-blackout')).toHaveCSS('opacity', '1');
  await playTo(scene('epilogue').duration - 16);
  await expect(page.locator('#title-card')).toBeVisible();
  await expect(body).toHaveAttribute('data-screen', 'cutscene');
  const token = await body.getAttribute('data-token');
  await page.clock.runFor(1000);
  await expect(body).toHaveAttribute('data-screen', 'completed');
  await expect(cutscene).toHaveCount(0);
  await expect(page.getByText('КОНЕЦ')).toHaveCount(0);
  await page.clock.runFor(5000);
  await expect(body).toHaveAttribute('data-screen', 'completed');
  await page.locator('#back-to-menu').click();
  await expect(body).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await expect(body).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await ready('prologue');
  expect(Number(await body.getAttribute('data-token'))).toBeGreaterThan(Number(token));
});

test('the shared sound setting mutes without blocking, applies live during playback and survives the menu and a new run', async ({ page }) => {
  await trackAudio(page);
  await page.goto(fixture);
  await page.locator('#sound').click();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#backstory').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('#caption-typed')).toContainText('Когда-то');
  expect(await audioStates(page)).toEqual([]);
  await page.locator('#sound').click();
  await expect.poll(() => audioStates(page)).toEqual(['running']);
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await page.locator('#sound').click();
  await expect.poll(() => audioStates(page)).toEqual(['suspended']);
  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#new-game').click();
  await skipIntro(page);
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('#caption-typed')).toContainText('Я готовился');
  expect(await audioStates(page)).toEqual(['closed']);
  await page.locator('#sound').click();
  await expect.poll(() => audioStates(page)).toEqual(['closed', 'running']);
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
});

type LifecycleWindow = Window & {
  lifecycleProbe(): { listeners: [string, number][]; audio: string[] };
};

test('reopening the intro and changing chapters never accumulate browser listeners; a closed launch closes its audio and logs nothing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (['error', 'warning'].includes(message.type())) errors.push(message.text()); });
  await page.addInitScript(() => {
    const tracked = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const watched = new Set(['blur', 'focus', 'pagehide', 'pageshow', 'visibilitychange']);
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function(type, listener, options) {
      if ((this === window || this === document) && watched.has(type) && listener) {
        const key = `${this === window ? 'window' : 'document'}:${type}`;
        if (!tracked.has(key)) tracked.set(key, new Set());
        tracked.get(key)!.add(listener);
      }
      return add.call(this, type, listener, options);
    };
    EventTarget.prototype.removeEventListener = function(type, listener, options) {
      if ((this === window || this === document) && listener) tracked.get(`${this === window ? 'window' : 'document'}:${type}`)?.delete(listener);
      return remove.call(this, type, listener, options);
    };
    const contexts: AudioContext[] = [];
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor() {
        super();
        contexts.push(this);
      }
    };
    Object.assign(window, {
      lifecycleProbe: () => ({ listeners: [...tracked].map(([key, listeners]) => [key, listeners.size]), audio: contexts.map((context) => context.state) }),
    });
  });
  await page.goto(fixture);
  const probe = () => page.evaluate(() => (window as unknown as LifecycleWindow).lifecycleProbe());
  const cutscene = page.locator('#game-scene');
  const body = page.locator('body');
  const mountedOnce = async () => {
    const { listeners } = await probe();
    expect(listeners.map(([key]) => key).sort()).toEqual(['document:visibilitychange', 'window:blur', 'window:focus', 'window:pagehide', 'window:pageshow']);
    for (const [, count] of listeners) expect(count).toBe(1);
  };
  for (let round = 0; round < 3; round++) {
    await page.locator('#backstory').click();
    await expect(cutscene).toHaveAttribute('data-scene', 'intro');
    await mountedOnce();
    await skipIntro(page);
    await expect(body).toHaveAttribute('data-screen', 'menu');
    await expect.poll(async () => (await probe()).listeners.every(([, count]) => count === 0)).toBe(true);
  }
  expect((await probe()).audio).toEqual(['closed', 'closed', 'closed']);

  await page.locator('#new-game').click();
  await expect(body).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await mountedOnce();
  const startedAudio = (await probe()).audio;
  expect(startedAudio.at(-1)).toBe('running');
  expect(startedAudio.slice(0, -1).every(state => state === 'closed')).toBe(true);
  await page.locator('#fixture-end-scene').click();
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await mountedOnce();
  const chapterAudio = (await probe()).audio;
  expect(chapterAudio.at(-1)).toBe('running');
  expect(chapterAudio.slice(0, -1).every(state => state === 'closed')).toBe(true);
  await page.locator('#fixture-end-scene').click();
  await expect(body).toHaveAttribute('data-screen', 'fight');
  await expect.poll(async () => (await probe()).listeners.every(([, count]) => count === 0)).toBe(true);
  await expect.poll(async () => (await probe()).audio.every(state => state === 'closed')).toBe(true);
  expect(errors).toEqual([]);
});

test('unavailable audio is announced under the frame and does not block the scene or its end', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'AudioContext', { value: class { constructor() { throw new Error('Audio unavailable'); } } });
  });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(fixture);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await expect(page.locator('body')).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('#game-status')).toHaveText('Звук недоступен в этом браузере. Просмотр продолжится без звука.');
  await page.clock.runFor(1500);
  await expect(page.locator('#caption-typed')).toContainText('Я готовился');
  await page.clock.runFor(scene('prologue').duration);
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'worker');
});
