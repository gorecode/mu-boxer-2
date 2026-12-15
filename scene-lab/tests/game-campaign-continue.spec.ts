import { skipIntro } from './cutscene-input.ts';
import { installPad, winPassiveWithKeys, winWithPad } from './gamepad-helpers.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { campaignStorageKey, encodeCampaign } from '../src/game/campaign.ts';
import { harness } from '../browser-harness.ts';

/**
 * Issue #795: the main menu resumes the campaign from the one saved chapter.
 * Continue appears only for a valid checkpoint, survives reloads, and New Game
 * replaces the save only after an explicit confirmation. The fights are the
 * stock authored route: the Worker win creates the first checkpoint, the later
 * chapters and the epilogue are reached through the same route definitions.
 */
const origin = harness.previewBase;
/** The reduced arena raster keeps the one real fight cheap; the menu is untouched by it. */
const gameUrl = () => `${origin}/game.html?renderScale=0.25`;
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const arena = (page: Page) => page.locator('#arena');
const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;
const menuOrder = (page: Page): Promise<string[]> =>
  page.locator('.game-menu-actions > *')
    .evaluateAll(elements => elements.flatMap(element => element.id ? [element.id] : []));
const storedStage = (page: Page): Promise<string | null> =>
  page.evaluate(key => {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    try { return (JSON.parse(raw) as { stage?: string }).stage ?? null; } catch { return null; }
  }, campaignStorageKey);

/**
 * Seeds the one save slot for the first document load only. The init script
 * replays on every navigation, so a session guard keeps a reload from
 * overwriting whatever the running game wrote into the slot.
 */
function seedCampaign(page: Page, stage: 'precinct' | 'queue'): Promise<void> {
  return (async () => {
    await page.addInitScript(({ key, value }) => {
      if (sessionStorage.getItem('campaign-seeded') !== '1') {
        sessionStorage.setItem('campaign-seeded', '1');
        localStorage.setItem(key, value);
      }
    }, { key: campaignStorageKey, value: encodeCampaign(stage) });
  })();
}

/** Opens the game with the fake clock installed; the title screen is the initial screen. */
async function openGame(page: Page, difficulty?: 'warmup' | 'street'): Promise<void> {
  if (difficulty) {
    await page.addInitScript(value => localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, difficulty: value })), difficulty);
  }
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl());
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

/**
 * A reload keeps localStorage and opens the menu again. The fake clock does not
 * survive the navigation, so it is pinned again before any playback is driven.
 */
async function reloadGame(page: Page): Promise<void> {
  await page.reload();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.clock.install({ time: new Date('2026-01-01T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T10:00:00Z'));
}

/** Plays the current cutscene out through the fake clock and expects the shell on `screen`. */
async function playStage(page: Page, stage: string, next: { screen: string; stage?: string }): Promise<void> {
  await expect(cutscene(page)).toHaveAttribute('data-scene', stage);
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration(stage) + 500);
  await expect(body(page)).toHaveAttribute('data-screen', next.screen);
  if (next.stage) await expect(body(page)).toHaveAttribute('data-stage', next.stage);
}

/** Exits the current story chapter through its own pause card, back to the menu. */
async function exitChapterToMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('#cutscene-menu')).toBeVisible();
  await page.locator('#cutscene-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

test('a clean profile shows only New Game; a saved Worker win reloads into Continue and a fresh Officer fight', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await installPad(page);
  await openGame(page, 'warmup');

  // Clean profile: no checkpoint, no Continue, the menu starts on New Game.
  await expect(page.locator('#continue')).toHaveCount(0);
  expect(await menuOrder(page)).toEqual(['new-game', 'versus', 'practice', 'backstory', 'dev-tools', 'settings']);
  await expect(page.locator('#new-game')).toBeFocused();
  expect(await storedStage(page)).toBeNull();
  await page.screenshot({ path: info.outputPath('menu-clean-ru-1366x768.png') });

  // The stock route: intro, prologue, the Worker fight, and the win result.
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await playStage(page, 'prologue', { screen: 'cutscene', stage: 'worker' });
  await playStage(page, 'worker', { screen: 'fight', stage: 'worker' });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await winWithPad(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');

  // The win of a real fight is already a resumable chapter while the result is open.
  expect(await storedStage(page)).toBe('precinct');

  // Reload with the win result open: the menu offers Continue into that chapter.
  await reloadGame(page);
  await expect(page.locator('#continue')).toBeVisible();
  await expect(page.locator('#continue')).toHaveText('Продолжить');
  await expect(page.locator('#continue')).toBeFocused();
  expect(await menuOrder(page)).toEqual(['continue', 'new-game', 'versus', 'practice', 'backstory', 'dev-tools', 'settings']);
  await page.screenshot({ path: info.outputPath('menu-continue-ru-1366x768.png') });

  // Continue starts the saved chapter's own opening cutscene.
  await page.locator('#continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');

  // ...and then a fresh Officer encounter: a new fight with no result carried over.
  await page.clock.runFor(duration('precinct') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'precinct');
  await expect(body(page)).toHaveAttribute('data-result', '');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
});

test('an exited chapter survives reload, Continue reopens it, and New Game replaces the save only after confirmation', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedCampaign(page, 'precinct');
  await openGame(page);

  // The checkpoint offers Continue and opens the Officer chapter.
  await expect(page.locator('#continue')).toBeFocused();
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');

  // Exit during that chapter; the save keeps pointing at it.
  await exitChapterToMenu(page);
  expect(await storedStage(page)).toBe('precinct');
  await reloadGame(page);
  await expect(page.locator('#continue')).toBeVisible();
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await exitChapterToMenu(page);

  // New Game with valid progress asks once; Escape cancels and keeps the save.
  await page.locator('#new-game').click();
  await expect(page.locator('#confirm-new-game')).toBeVisible();
  await expect(page.locator('#new-game-confirm-text')).toHaveText('Начать сюжет заново? Текущий прогресс будет потерян.');
  await expect(page.locator('#confirm-new-game')).toBeFocused();
  await page.screenshot({ path: info.outputPath('menu-confirm-ru-1366x768.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('#confirm-new-game')).toHaveCount(0);
  await expect(page.locator('#continue')).toBeVisible();
  await expect(page.locator('#new-game')).toBeFocused();
  expect(await storedStage(page)).toBe('precinct');

  // Cancel keeps the save usable: Continue still opens the same chapter.
  await page.locator('#new-game').click();
  await page.locator('#cancel-new-game').click();
  await expect(page.locator('#confirm-new-game')).toHaveCount(0);
  await expect(page.locator('#continue')).toBeVisible();
  expect(await storedStage(page)).toBe('precinct');
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await exitChapterToMenu(page);

  // The same dialog in English, driven by the existing Settings screen.
  await page.locator('#settings').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#continue')).toHaveText('Continue');
  await page.locator('#new-game').click();
  await expect(page.locator('#new-game-confirm-text')).toHaveText('Restart the story? Current progress will be lost.');
  await expect(page.locator('#confirm-new-game')).toHaveText('Start over');
  await expect(page.locator('#cancel-new-game')).toHaveText('Cancel');
  await page.screenshot({ path: info.outputPath('menu-confirm-en-1366x768.png') });

  // Confirming restarts the intro and the prologue route, replacing the save.
  await page.locator('#confirm-new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  expect(await storedStage(page)).toBeNull();
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(await storedStage(page)).toBe('prologue');
});

test('Continue reaches a later chapter and the epilogue across reloads and clears once the run completes', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedCampaign(page, 'queue');
  await openGame(page);

  // The saved chapter's cutscene opens its temporary fight on the authored arena.
  await page.locator('#continue').click();
  await playStage(page, 'queue', { screen: 'fight', stage: 'queue' });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-queue');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  await expect(page.locator('#fight-temporary-opponent')).toHaveText('Временный противник: манекен');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await winPassiveWithKeys(page)).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();

  // A reload in the middle of the Bandit chapter keeps the checkpoint.
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  expect(await storedStage(page)).toBe('bandit');
  await reloadGame(page);
  await page.locator('#continue').click();
  await playStage(page, 'bandit', { screen: 'fight', stage: 'bandit' });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  await expect(page.locator('#fight-temporary-opponent')).toHaveText('Временный противник: манекен');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await winPassiveWithKeys(page)).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();

  // The epilogue itself is a resumable chapter: reload before it plays out.
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
  expect(await storedStage(page)).toBe('epilogue');
  await reloadGame(page);
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');

  // The stock ending clears the checkpoint at completion.
  await page.clock.runFor(duration('epilogue') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'completed');
  expect(await storedStage(page)).toBeNull();
  await page.locator('#back-to-menu').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#continue')).toHaveCount(0);
  expect(await menuOrder(page)).toEqual(['new-game', 'versus', 'practice', 'backstory', 'dev-tools', 'settings']);
  await page.screenshot({ path: info.outputPath('menu-completed-ru-1366x768.png') });

  // Without a save New Game starts directly, no confirmation in between.
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await expect(page.locator('#confirm-new-game')).toHaveCount(0);
});

test('missing or corrupt checkpoint data opens a usable main menu', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route');
  // Each iteration adds one more seed script; the last write wins, so every
  // navigation boots with exactly the value under test.
  for (const corrupt of ['{', 'not json', '[]', '"precinct"', '{"version":99,"stage":"worker"}', '{"version":1,"stage":"intro"}', '{"stage":"worker"}']) {
    await page.addInitScript(value => localStorage.setItem('mu-boxer.campaign', value), corrupt);
    await openGame(page);
    await expect(page.locator('#continue')).toHaveCount(0);
    await expect(page.locator('#new-game')).toBeVisible();
    await page.locator('#new-game').click();
    await expect(body(page)).toHaveAttribute('data-screen', 'intro');
    await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  }
});
