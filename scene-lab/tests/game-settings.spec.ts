import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';
import { installPad, press } from './gamepad-helpers.ts';
import { skipIntro } from './cutscene-input.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

const origin = harness.previewBase;
const gameUrl = `${origin}/game.html`;
const body = (page: Page) => page.locator('body');
const duration = (id: string) => scenes.find((scene) => scene.id === id)!.duration;
const settingsJson = (page: Page) => page.evaluate(() => navigator.locks.request(
  'mu-boxer.settings', { mode: 'shared' }, () => localStorage.getItem('mu-boxer.settings'),
));
const legacyLocale = (page: Page) => page.evaluate(() => localStorage.getItem('mu-boxer.locale'));

async function toMenu(page: Page): Promise<void> {
  await page.goto(gameUrl);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function openSettings(page: Page): Promise<void> {
  await page.locator('#settings').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
  await expect(page.locator('#settings-screen')).toBeVisible();
}

async function setTab(page: Page, tab: 'game' | 'controls' | 'dev'): Promise<void> {
  await page.locator(`#settings-tab-${tab}`).click();
  await expect(page.locator(`#settings-tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator(`#settings-panel-${tab}`)).toBeVisible();
  for (const other of ['game', 'controls', 'dev'].filter(name => name !== tab)) {
    await expect(page.locator(`#settings-panel-${other}`)).toHaveCount(0);
  }
}

/** Cyan pixels of the hitbox legend drawn by the real renderer at the arena's top-left. */
const hitboxPixels = (page: Page) => page.locator('#arena').evaluate((canvas: HTMLCanvasElement) => {
  const context = canvas.getContext('2d');
  if (!context) return 0;
  const { data } = context.getImageData(40, 130, 320, 60);
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index]! < 150 && data[index + 1]! > 170 && data[index + 2]! > 170) count++;
  }
  return count;
});

test('the menu opens settings, both tabs edit one saved snapshot and Back restores focus', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await toMenu(page);
  await expect(page.locator('#new-game')).toBeFocused();
  // The old quick language/sound panel is gone; the menu keeps only the corner fullscreen icon.
  await expect(page.locator('#game-system')).toHaveCount(0);
  await expect(page.locator('#game-sound')).toHaveCount(0);
  await expect(page.locator('#lang-ru')).toHaveCount(0);
  await expect(page.locator('#game-fullscreen')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#settings')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.locator('#settings-tab-game')).toBeFocused();
  await expect(page.locator('#settings-tab-game')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#settings-panel-game')).toBeVisible();
  await expect(page.locator('#settings-panel-dev')).toHaveCount(0);
  await expect(page.locator('.game-settings-heading')).toHaveCount(0);
  await expect(page.locator('.game-settings-hints')).toHaveCount(0);
  await expect(page.locator('#settings-sound')).toHaveText('ВКЛ');
  await expect(page.locator('#settings-sound')).toHaveAccessibleName('ЗВУК: ВКЛ');

  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#settings-sound')).toHaveText('ВЫКЛ');
  await expect(page.locator('#settings-sound')).toHaveAccessibleName('ЗВУК: ВЫКЛ');
  let stored = JSON.parse((await settingsJson(page))!);
  expect(stored).toEqual({
    version: 1,
    locale: 'ru',
    soundEnabled: false,
    difficulty: 'street',
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: {
      keyboard: { p1: stored.controls.keyboard.p1, p2: stored.controls.keyboard.p2 },
      gamepad: { p1: stored.controls.gamepad.p1, p2: stored.controls.gamepad.p2 },
    },
  });

  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#settings-hitboxes').click();
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#settings-camera').click();
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');
  stored = JSON.parse((await settingsJson(page))!);
  expect(stored.soundEnabled).toBe(false);
  expect(stored.dev).toEqual({ showHitboxes: true, combatCameraEnabled: false });

  // The tab strip owns arrow keys; Enter and Space never fall through to a game action.
  await page.locator('#settings-tab-dev').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#settings-tab-controls')).toBeFocused();
  await expect(page.locator('#settings-tab-controls')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#settings-tab-game')).toBeFocused();
  await expect(page.locator('#settings-tab-game')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');

  await page.keyboard.press('Escape');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#settings')).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');

  // A dark-screen decision survives reload; the camera value stays in the same snapshot.
  await page.reload();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');
  await page.locator('#settings-camera').click();
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');
  expect(JSON.parse((await settingsJson(page))!).dev).toEqual({ showHitboxes: true, combatCameraEnabled: true });
});

test('the gamepad reaches the tabs and controls and East returns to the menu', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await press(page, 0); // selects the controller; the press is consumed
  await press(page, 1); // East skips the intro
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toBeFocused();
  await press(page, 13);
  await press(page, 13);
  await press(page, 13);
  await press(page, 13);
  await press(page, 13);
  await expect(page.locator('#settings')).toBeFocused();
  await press(page, 0);
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
  await expect(page.locator('#settings-tab-game')).toBeFocused();

  await press(page, 13);
  await expect(page.locator('#settings-tab-controls')).toBeFocused();
  await press(page, 13);
  await expect(page.locator('#settings-tab-dev')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-panel-dev')).toBeVisible();
  await press(page, 13);
  await expect(page.locator('#settings-hitboxes')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');
  await press(page, 13);
  await expect(page.locator('#settings-camera')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');

  await press(page, 1);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#settings')).toBeFocused();
});

test('the old locale key becomes the versioned language and both stay in sync', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.addInitScript(() => localStorage.setItem('mu-boxer.locale', 'en'));
  await page.goto(gameUrl);
  await expect(page.locator('#new-game')).toHaveText('New game');
  await expect(page.locator('#settings')).toHaveText('Settings');
  await openSettings(page);
  await expect(page.locator('#settings-tab-dev')).toHaveText('DEV');
  await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-sound')).toHaveText('ON');
  await expect(page.locator('#settings-sound')).toHaveAccessibleName('SOUND: ON');

  await page.locator('#settings-sound').click();
  expect(JSON.parse((await settingsJson(page))!).locale).toBe('en');
  expect(await legacyLocale(page)).toBe('en');

  await page.locator('#settings-lang-ru').click();
  await expect(page.locator('#settings-lang-ru')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-tab-game')).toHaveText('ИГРА');
  expect(JSON.parse((await settingsJson(page))!).locale).toBe('ru');
  expect(await legacyLocale(page)).toBe('ru');
});

test('changing language and sound never drops the stored camera choice', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'en',
    soundEnabled: true,
    dev: { showHitboxes: true, combatCameraEnabled: false },
  })));
  await page.goto(gameUrl);
  await openSettings(page);
  await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#settings-sound').click();
  await page.locator('#settings-lang-ru').click();
  const stored = JSON.parse((await settingsJson(page))!);
  expect(stored.soundEnabled).toBe(false);
  expect(stored.locale).toBe('ru');
  expect(stored.dev).toEqual({ showHitboxes: true, combatCameraEnabled: false });
});

test('restore defaults resets sound, hitboxes and the hidden camera value', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: false,
    dev: { showHitboxes: true, combatCameraEnabled: false },
  })));
  await page.goto(gameUrl);
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');

  await setTab(page, 'game');
  await page.locator('#settings-reset').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-status')).toHaveText('Настройки сброшены.');
  const stored = JSON.parse((await settingsJson(page))!);
  expect(stored).toEqual({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    difficulty: 'street',
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: {
      keyboard: { p1: stored.controls.keyboard.p1, p2: stored.controls.keyboard.p2 },
      gamepad: { p1: stored.controls.gamepad.p1, p2: stored.controls.gamepad.p2 },
    },
  });
  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'false');
});

test('the difficulty choice persists, localizes and falls back from a broken value', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.goto(gameUrl);
  await page.evaluate(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'en',
    soundEnabled: true,
    difficulty: 'warmup',
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-difficulty-label')).toHaveText(/difficulty/i);
  await expect(page.locator('#settings-difficulty-warmup')).toHaveText(/warm-up/i);
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#settings-difficulty-street').click();
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'false');
  const stored = JSON.parse((await settingsJson(page))!);
  expect(stored.difficulty).toBe('street');
  expect(stored.controls.keyboard.p1.light).toEqual(['KeyJ']);

  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');

  // An unknown level falls back to street without touching the neighbours.
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('mu-boxer.settings')!);
    localStorage.setItem('mu-boxer.settings', JSON.stringify({ ...saved, difficulty: 'hardcore' }));
  });
  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'false');
  expect(JSON.parse((await settingsJson(page))!).locale).toBe('en');
});

test('two loaded settings tabs preserve different field edits on reload', async ({ context }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  const first = await context.newPage();
  const second = await context.newPage();
  for (const page of [first, second]) {
    await toMenu(page);
    await openSettings(page);
    await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  }
  await first.bringToFront();
  await first.locator('#settings-sound').click();
  await expect.poll(async () => JSON.parse((await settingsJson(first)) ?? '{}')).toMatchObject({ soundEnabled: false });
  await second.bringToFront();
  await second.locator('#settings-difficulty-warmup').click();
  await expect.poll(async () => JSON.parse((await settingsJson(second)) ?? '{}')).toMatchObject({
    soundEnabled: false, difficulty: 'warmup',
  });
  await second.reload();
  await openSettings(second);
  await expect(second.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(second.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');
});

test('the story fight launches with the difficulty chosen in settings', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight renderer');
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1,
      locale: 'ru',
      soundEnabled: true,
      difficulty: 'warmup',
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    // Resume the Worker chapter through the real Continue action instead of replaying the opening scenes.
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'worker' }));
  });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const arena = page.locator('#arena');
  const cutscene = page.locator('#game-scene');
  const reachFight = async (): Promise<void> => {
    await page.locator('#continue').click();
    await expect(cutscene).toHaveAttribute('data-scene', 'worker');
    await expect(cutscene).toHaveAttribute('data-load', 'ready');
    await skipIntro(page);
    await expect(body(page)).toHaveAttribute('data-screen', 'fight');
    await expect(body(page)).toHaveAttribute('data-stage', 'worker');
    await expect(arena).toHaveAttribute('data-loaded', 'true');
    await page.clock.runFor(1800);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');
  };
  const finish = async (): Promise<void> => {
    for (let i = 0; i < 60 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(2000);
    await page.clock.runFor(3000);
    await expect(arena).toHaveAttribute('data-phase', /loss|draw/);
  };

  // The stored warmup profile is the one the real session runs with.
  await reachFight();
  await expect(arena).toHaveAttribute('data-difficulty', 'warmup');
  await finish();
  await page.locator('#fight-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  // The next launch re-reads the choice; a retry keeps it without a relaunch of the story.
  await openSettings(page);
  await page.locator('#settings-difficulty-street').click();
  await page.locator('#settings-back').click();
  await expect(page.locator('#settings')).toBeFocused();
  await reachFight();
  await expect(arena).toHaveAttribute('data-difficulty', 'street');
  await finish();
  await page.locator('#restart').click();
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-difficulty', 'street');
});

test('a difficulty change from the versus pause keeps the match and stores the choice', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop versus pause route');
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  const score = await page.locator('#versus-score').textContent();

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#versus-settings-toggle').click();
  await expect(page.locator('#settings-difficulty-warmup')).toContainText(/разминка/i);
  await page.locator('#settings-difficulty-warmup').click();
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  expect(await page.locator('#versus-score').textContent()).toBe(score);
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('warmup');

  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await page.locator('#versus-quit').click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('a difficulty change from the story pause keeps the fight and applies on the next launch', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop story pause route');
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1,
      locale: 'ru',
      soundEnabled: true,
      difficulty: 'warmup',
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    // Resume the Worker chapter through the real Continue action instead of replaying the opening scenes.
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'worker' }));
  });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const arena = page.locator('#arena');
  await page.locator('#continue').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-difficulty', 'warmup');
  await page.clock.runFor(2000);

  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  const hp = await page.locator('#player-hp').textContent();
  const time = await arena.getAttribute('data-time');
  await page.locator('#fight-settings-toggle').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await expect(page.locator('#settings-tab-game')).toBeFocused();
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-difficulty-street').click();
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');
  // The running warmup fight is untouched behind the panel.
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(arena).toHaveAttribute('data-difficulty', 'warmup');
  expect(await page.locator('#player-hp').textContent()).toBe(hp);
  expect(await arena.getAttribute('data-time')).toBe(time);

  // Both languages work inside the pause panel.
  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-back')).toHaveText(/back to pause/i);
  await page.locator('#settings-lang-ru').click();
  await expect(page.locator('#settings-back')).toHaveText(/назад к паузе/i);
  expect(await page.locator('#player-hp').textContent()).toBe(hp);

  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#settings-screen')).toHaveCount(0);
  await expect(page.locator('#resume')).toBeFocused();
  await expect(arena).toHaveAttribute('data-phase', 'paused');

  // Closing without another change keeps the pick and the fight.
  await page.locator('#fight-settings-toggle').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');
  expect(await page.locator('#player-hp').textContent()).toBe(hp);
  expect(await arena.getAttribute('data-time')).toBe(time);

  // Resume continues the same fight; the pick applies to the next launch.
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  expect(await page.locator('#player-hp').textContent()).toBe(hp);
  const timeAtResume = Number(await arena.getAttribute('data-time'));
  await page.clock.runFor(700);
  expect(Number(await arena.getAttribute('data-time'))).toBeGreaterThan(timeAtResume);

  for (let i = 0; i < 60 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena).toHaveAttribute('data-phase', /loss|draw/);
  await page.locator('#restart').click();
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-difficulty', 'street');
});

test('the pad reaches the story pause settings and East returns to the pause', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop story pad route');
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    difficulty: 'warmup',
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await press(page, 0); // selects the controller; the press is consumed
  const arena = page.locator('#arena');
  await page.locator('#new-game').click();
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  await press(page, 9);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(arena).toHaveAttribute('data-pad', 'ready');
  await expect(page.locator('#resume')).toBeFocused();
  await press(page, 13);
  await expect(page.locator('#pause-guide')).toBeFocused();
  await press(page, 13);
  await expect(page.locator('#fight-settings-toggle')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-screen')).toBeVisible();
  await expect(page.locator('#settings-tab-game')).toBeFocused();

  // Six steps down the flat list reach the «Улица» pick; South confirms it.
  for (let i = 0; i < 6; i++) await press(page, 13);
  await expect(page.locator('#settings-difficulty-street')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');

  // East is back: the pause card stays with the same paused fight.
  await press(page, 1);
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#settings-screen')).toHaveCount(0);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(arena).toHaveAttribute('data-difficulty', 'warmup');
  await expect(page.locator('#resume')).toBeFocused();

  await press(page, 9);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
});

test('fight.html reads the shared difficulty into its select and writes the choice back', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight page');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    difficulty: 'warmup',
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto('./fight.html?renderScale=0.25');
  await expect(page.locator('#difficulty')).toHaveValue('warmup');

  // The select is the same shared choice: a change here reaches the game snapshot…
  await page.locator('#difficulty').selectOption('street');
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');
  // …and the next launch on this page runs the new profile.
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-difficulty', 'street');
});

test('corrupt payload and blocked storage keep the game usable', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.goto(gameUrl);
  await page.evaluate(() => localStorage.setItem('mu-boxer.settings', '{not json'));
  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  expect(JSON.parse((await settingsJson(page))!).soundEnabled).toBe(false);

  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
});

test('a browser that blocks storage still applies changes in memory', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.addInitScript(() => {
    const blocked = (): never => { throw new Error('storage blocked'); };
    Storage.prototype.getItem = blocked;
    Storage.prototype.setItem = blocked;
  });
  await page.goto(gameUrl);
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await page.locator('#settings-hitboxes').click();
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
});

test('rejected fullscreen reports the existing fallback and keeps the screen usable', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fullscreen route');
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('Unavailable'));
  });
  await page.goto(gameUrl);
  await openSettings(page);
  await page.locator('#settings-fullscreen').click();
  await expect(page.getByText('Полный экран недоступен в этом браузере.')).toBeVisible();
  await expect(page.locator('#settings-fullscreen')).toHaveAttribute('aria-pressed', 'false');
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
});

test('the DEV hitbox choice reaches the real embedded fight renderer', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight renderer');
  test.setTimeout(120_000);
  // The pixel window is calibrated for the identity view; the follow camera has its own renderer coverage.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await openSettings(page);
  await setTab(page, 'dev');
  await page.locator('#settings-hitboxes').click();
  await page.locator('#settings-back').click();
  await expect(page.locator('#settings')).toBeFocused();

  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#hitboxes')).toBeChecked();
  await expect.poll(() => hitboxPixels(page)).toBeGreaterThan(150);
});

test('the DEV camera choice reaches each new embedded fight without a page reload', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight renderer');
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const arena = page.locator('#arena');
  const reachFight = async (): Promise<void> => {
    await page.locator('#new-game').click();
    // A saved chapter from an earlier run asks once before New Game replaces it.
    if (await page.locator('#confirm-new-game').count()) await page.locator('#confirm-new-game').click();
    await skipIntro(page);
    const cutscene = page.locator('#game-scene');
    await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
    await expect(cutscene).toHaveAttribute('data-load', 'ready');
    await page.clock.runFor(duration('prologue') + 500);
    await expect(cutscene).toHaveAttribute('data-scene', 'worker');
    await expect(cutscene).toHaveAttribute('data-load', 'ready');
    await page.clock.runFor(duration('worker') + 500);
    await expect(arena).toHaveAttribute('data-loaded', 'true');
    await page.clock.runFor(1800);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');
  };

  await reachFight();
  expect(await arena.getAttribute('data-camera')).toBe('off');
  expect(await arena.getAttribute('data-camera-scale')).toBe('1.0000');

  // A game fight has no pause-menu exit, so leave through the real loss result.
  for (let i = 0; i < 12 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena).toHaveAttribute('data-phase', 'loss');
  await page.locator('#fight-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  await openSettings(page);
  await setTab(page, 'dev');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');
  await page.locator('#settings-camera').click();
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#settings-back').click();
  await expect(page.locator('#settings')).toBeFocused();
  expect(page.url()).toBe(gameUrl);

  await reachFight();
  expect(await arena.getAttribute('data-camera')).toBe('on');
  expect(Number(await arena.getAttribute('data-camera-scale'))).toBeGreaterThan(1);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${info.project.name}-camera-settings-on.png`) });
});

test('reduced motion keeps the stored camera preference visible but the fight on the baseline', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight renderer');
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await openSettings(page);
  await setTab(page, 'dev');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#settings-back').click();

  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  expect(await arena.getAttribute('data-camera')).toBe('off');
  expect(await arena.getAttribute('data-camera-scale')).toBe('1.0000');
});

test('fight.html reads and writes the same sound and hitbox snapshot', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight page');
  // The pixel window is calibrated for the identity view; the follow camera has its own renderer coverage.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: false,
    dev: { showHitboxes: true, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('#hitboxes')).toBeChecked();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await expect.poll(() => hitboxPixels(page)).toBeGreaterThan(150);

  await page.locator('#hitboxes').uncheck();
  await expect.poll(() => hitboxPixels(page)).toBeLessThan(150);
  let stored = JSON.parse((await settingsJson(page))!);
  expect(stored.dev).toEqual({ showHitboxes: false, combatCameraEnabled: false });

  await page.locator('#sound').click();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'true');
  stored = JSON.parse((await settingsJson(page))!);
  expect(stored.soundEnabled).toBe(true);
  expect(stored.dev.combatCameraEnabled).toBe(false);
});

test('settings fit the acceptance viewports without clipping', async ({ page }) => {
  const checkFits = (page: Page, width: number, tab: string): Promise<void> => page.evaluate(() => {
    const viewport = { width: innerWidth, height: innerHeight };
    const scroll = document.querySelector('.game-settings-scroll') as HTMLElement;
    const targets = Array.from(document.querySelectorAll<HTMLElement>('#settings-screen button')).map((button) => {
      const box = button.getBoundingClientRect();
      return { id: button.id, left: box.left, right: box.right, width: box.width, height: box.height };
    });
    return Promise.resolve({
      overflowX: scroll.scrollWidth <= scroll.clientWidth + 1,
      documentOverflowX: document.documentElement.scrollWidth <= viewport.width,
      contentFits: scroll.scrollHeight <= scroll.clientHeight + 1,
      targets,
    });
  }).then((metrics: {
    overflowX: boolean; documentOverflowX: boolean; contentFits: boolean;
    targets: { id: string; left: number; right: number; height: number }[];
  }) => {
    expect(metrics.overflowX, `${width}x ${tab}: no horizontal overflow`).toBe(true);
    expect(metrics.documentOverflowX, `${width}x ${tab}: no page overflow`).toBe(true);
    expect(metrics.contentFits, `${width}x ${tab}: controls fit without clipping`).toBe(true);
    for (const target of metrics.targets) {
      expect(target.left, `${target.id} left edge`).toBeGreaterThanOrEqual(0);
      expect(target.right, `${target.id} right edge`).toBeLessThanOrEqual(width + 1);
      expect(target.height, `${target.id} touch height`).toBeGreaterThanOrEqual(40);
    }
  });
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(gameUrl);
    await openSettings(page);
    for (const tab of ['game', 'controls', 'dev'] as const) {
      await setTab(page, tab);
      await checkFits(page, width, tab);
      // The controls tab carries the pad section too: both devices must fit.
      if (tab === 'controls') {
        await page.locator('#settings-controls-device-gamepad').click();
        await expect(page.locator('#settings-panel-controls')).toHaveAttribute('data-device', 'gamepad');
        await checkFits(page, width, `${tab} gamepad`);
        await page.locator('#settings-controls-device-keyboard').click();
      }
    }
  }
});
