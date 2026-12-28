import { skipIntro } from './cutscene-input.ts';
import { installPad, press, winBanditFight, winGrandmaFight, winWithPad } from './gamepad-helpers.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { campaignStorageKey, encodeCampaign } from '../src/game/campaign.ts';
import type { StageId } from '../src/game/route.ts';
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
function seedCampaign(page: Page, stage: StageId): Promise<void> {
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
  await expect(page.locator('#continue')).toHaveText('Продолжить Участковый');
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

test('keyboard and pad keep the selection in sight on short screens and a second confirm preserves the save', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await seedCampaign(page, 'epilogue');
  await installPad(page);
  await openGame(page);
  const selected = async (id: string) => {
    const item = page.locator('#' + id);
    await expect(item).toBeFocused();
    await expect(item).toBeInViewport({ ratio: 0.99 });
  };
  await selected('continue');
  await page.keyboard.press('ArrowUp');
  await selected('game-fullscreen');
  await page.keyboard.press('ArrowUp');
  await selected('settings');
  await page.keyboard.press('ArrowDown');
  await selected('game-fullscreen');
  await page.keyboard.press('ArrowDown');
  await selected('continue');
  await press(page, 0);
  await press(page, 12);
  await selected('game-fullscreen');
  await press(page, 12);
  await selected('settings');
  await press(page, 13);
  await selected('game-fullscreen');
  await press(page, 13);
  await selected('continue');
  await press(page, 13);
  await selected('new-game');
  await press(page, 0);
  await selected('cancel-new-game');
  await press(page, 0);
  await selected('new-game');
  expect(await storedStage(page)).toBe('epilogue');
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
  await expect(page.locator('#cancel-new-game')).toBeFocused();
  await page.screenshot({ path: info.outputPath('menu-confirm-ru-1366x768.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('#confirm-new-game')).toHaveCount(0);
  await expect(page.locator('#continue')).toBeVisible();
  await expect(page.locator('#new-game')).toBeFocused();
  expect(await storedStage(page)).toBe('precinct');

  // Cancel keeps the save usable: Continue still opens the same chapter.
  await page.locator('#new-game').click();
  await page.keyboard.press('Enter');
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
  await expect(page.locator('#continue')).toHaveText('Continue Beat officer');
  await page.locator('#new-game').click();
  await expect(page.locator('#new-game-confirm-text')).toHaveText('Restart the story? Current progress will be lost.');
  await expect(page.locator('#confirm-new-game')).toHaveText('Start over');
  await expect(page.locator('#cancel-new-game')).toHaveText('Cancel');
  await page.screenshot({ path: info.outputPath('menu-confirm-en-1366x768.png') });

  // Confirming restarts the intro and the prologue route, replacing the save.
  await page.locator('#confirm-new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await expect.poll(() => storedStage(page)).toBeNull();
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await expect.poll(() => storedStage(page)).toBe('prologue');
});

test('Continue reaches a later chapter and the epilogue across reloads and clears once the run completes', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedCampaign(page, 'queue');
  await page.addInitScript(() => { Math.random = () => 0; });
  await openGame(page);

  // The saved chapter's cutscene opens the real Grandma fight on the authored arena (#1020).
  await page.locator('#continue').click();
  await playStage(page, 'queue', { screen: 'fight', stage: 'queue' });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-queue');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await winGrandmaFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();

  // A reload in the middle of the Bandit chapter keeps the checkpoint and
  // opens the released Bandit fight in the manager's office.
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  await expect.poll(() => storedStage(page)).toBe('bandit');
  await reloadGame(page);
  await page.locator('#continue').click();
  await playStage(page, 'bandit', { screen: 'fight', stage: 'bandit' });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('.worker-hud strong')).toHaveText('БАНДИТ');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();

  // The epilogue itself is a resumable chapter: reload before it plays out.
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
  await expect.poll(() => storedStage(page)).toBe('epilogue');
  await reloadGame(page);
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');

  // The stock ending clears the checkpoint at completion.
  await page.clock.runFor(duration('epilogue') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'completed');
  await expect.poll(() => storedStage(page)).toBeNull();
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

for (const locale of ['ru', 'en'] as const) {
  test(`completion cover keeps the ending and menu action legible after rotation and zoom (${locale})`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const touch = info.project.name === 'mobile';
    const heading = locale === 'ru' ? 'ИСТОРИЯ ПРОЙДЕНА' : 'STORY COMPLETE';
    const label = locale === 'ru' ? 'В главное меню' : 'Main menu';
    await page.setViewportSize(touch ? { width: 390, height: 844 } : { width: 1366, height: 768 });
    await seedCampaign(page, 'epilogue');
    await page.addInitScript(lang => {
      localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, locale: lang, soundEnabled: false }));
    }, locale);
    await openGame(page);
    if (touch) await page.locator('#continue').tap();
    else await page.keyboard.press('Enter');
    await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    await page.clock.fastForward(duration('epilogue') - 1000);
    await page.clock.runFor(50);
    await expect(page.locator('#title-card')).toBeVisible();
    await expect(page.locator('#completed')).toHaveCount(0);
    await page.clock.runFor(1500);

    const cover = page.getByRole('main', { name: heading });
    const back = cover.getByRole('button', { name: new RegExp(`^${label}$`, 'i') });
    await expect(cover.getByRole('heading', { level: 1 })).toHaveText(heading);
    await expect(back).toBeFocused();
    await expect(page.locator('#title-card')).toHaveCount(0);
    await expect.poll(() => storedStage(page)).toBeNull();
    await cover.locator('img[alt=""]').evaluate(async el => (el as HTMLImageElement).decode());
    await page.evaluate(async () => { await document.fonts.ready; });
    const sizes = touch ? [[320, 568], [568, 320], [390, 844], [844, 390], [768, 1024]] :
      [[1366, 768], [1920, 1080], [683, 384]];
    for (const zoom of [100, 200]) {
      if (zoom === 200) await page.addStyleTag({ content: 'html { font-size: 200% }' });
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const layout = await cover.evaluate(root => {
          const title = root.querySelector('h1')!;
          const action = root.querySelector('button')!;
          const box = action.getBoundingClientRect();
          const headingBox = title.getBoundingClientRect();
          const inside = (b: DOMRect) => b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
          const clear = [.1, .5, .9].every(x => [.2, .8].every(y =>
            action.contains(document.elementFromPoint(box.x + x * box.width, box.y + y * box.height))));
          return {
            fits: root.scrollWidth <= root.clientWidth && root.scrollHeight <= root.clientHeight,
            legible: parseFloat(getComputedStyle(title).fontSize) >= 24 && parseFloat(getComputedStyle(action).fontSize) >= 16,
            separate: inside(headingBox) && inside(box) && headingBox.bottom < box.top,
            reachable: clear && box.height >= 44 && action.scrollWidth <= action.clientWidth && action.scrollHeight <= action.clientHeight,
          };
        });
        expect(layout, `${width}×${height} at ${zoom}%`).toEqual({ fits: true, legible: true, separate: true, reachable: true });
      }
    }
    await expect(back).toBeFocused();
    if (touch) await back.tap();
    else await page.keyboard.press('Enter');
    await expect(page.locator('#new-game')).toBeFocused();
    await expect(page.locator('#continue')).toHaveCount(0);
    await reloadGame(page);
    await expect(page.locator('#continue')).toHaveCount(0);
    if (touch) await page.locator('#new-game').tap();
    else await page.keyboard.press('Enter');
    await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  });
}

test('completion cover still clears the chapter and offers a gamepad return without the illustration', async ({ page }) => {
  await installPad(page);
  await seedCampaign(page, 'epilogue');
  await page.route('**/art/intro-gym-v4.webp', route => route.abort());
  await openGame(page);
  await continueThroughScene(page, 'epilogue');
  await expect(body(page)).toHaveAttribute('data-screen', 'completed');
  await expect(page.getByRole('heading', { name: 'ИСТОРИЯ ПРОЙДЕНА' })).toBeVisible();
  await expect(page.locator('#completed img')).toHaveCount(0);
  await expect(page.locator('#back-to-menu')).toBeFocused();
  await expect.poll(() => storedStage(page)).toBeNull();
  // The first deliberate press selects the controller, without confirming a menu action.
  await expect(page.locator('#game-pad-status')).toHaveAttribute('data-state', 'waiting');
  await press(page, 0);
  await expect(page.locator('#game-pad-status')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#back-to-menu')).toBeFocused();
  await press(page, 0);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#continue')).toHaveCount(0);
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

/**
 * Issue #941: the one save slot keeps the newest valid checkpoint. A page that
 * could not commit says what a reload will resume, and a page holding an older
 * view cannot regress, clear or restore a slot another page advanced. Every
 * chapter boundary here is a pure scene (Prologue → Worker, Epilogue →
 * completion), so the real route runs without a fight.
 */
const notice = (page: Page) => page.locator('#game-save-notice');

/** Makes every later write of the save slot throw until the page turns it off. */
function failCampaignWrites(page: Page): Promise<void> {
  return (async () => {
    await page.addInitScript(key => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function patched(this: Storage, name: string, value: string) {
        if (name === key && (window as unknown as { failCampaignWrites?: boolean }).failCampaignWrites === true) {
          throw new DOMException('quota', 'QuotaExceededError');
        }
        return setItem.call(this, name, value);
      };
    }, campaignStorageKey);
  })();
}

const setWriteFailure = (page: Page, failing: boolean): Promise<void> =>
  page.evaluate(value => { (window as unknown as { failCampaignWrites?: boolean }).failCampaignWrites = value; }, failing);

/** Continues into the saved chapter and plays its opening scene out through the hold gesture. */
async function continueThroughScene(page: Page, stage: string): Promise<void> {
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', stage);
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
}

test('two tabs of one profile keep the newer checkpoint and refuse outdated writes and clears', async ({ context }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route');
  test.setTimeout(180_000);
  const older = await context.newPage();
  const newer = await context.newPage();
  for (const page of [older, newer]) {
    await page.setViewportSize({ width: 1366, height: 768 });
    await seedCampaign(page, 'prologue');
  }
  await openGame(older);
  await openGame(newer);
  // Both pages start from the same revision of the one slot.
  await expect(older.locator('#continue')).toBeVisible();
  await expect(newer.locator('#continue')).toBeVisible();

  const release = await newer.evaluateHandle(async key => {
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    await new Promise<void>((resolve, reject) => {
      void navigator.locks.request(key, () => { resolve(); return wait; }).catch(reject);
    });
    return finish;
  }, campaignStorageKey);
  const queued = () => newer.evaluate(async key =>
    (await navigator.locks.query()).pending?.filter(lock => lock.name === key).length, campaignStorageKey);

  // The Worker checkpoint and the other tab's clear both contend for the slot.
  await newer.bringToFront();
  await continueThroughScene(newer, 'prologue');
  await expect(body(newer)).toHaveAttribute('data-stage', 'worker');
  await expect.poll(queued).toBe(1);
  expect(await storedStage(newer)).toBe('prologue');

  // The older tab still holds the Prologue view: its confirmed New Game cannot clear the newer checkpoint.
  await older.bringToFront();
  await older.locator('#new-game').click();
  await expect(older.locator('#confirm-new-game')).toBeVisible();
  await older.locator('#confirm-new-game').click();
  await expect(body(older)).toHaveAttribute('data-screen', 'intro');
  await expect.poll(queued).toBe(2);
  expect(await storedStage(newer)).toBe('prologue');
  await release.evaluate(finish => finish());
  await release.dispose();
  await expect.poll(() => storedStage(newer)).toBe('worker');
  await expect(notice(newer)).toHaveCount(0);
  await expect(notice(older)).toBeVisible();
  await expect(notice(older)).toHaveText('В другой вкладке сохранена более новая глава — эта не записана. После перезагрузки продолжится глава «Рабочий».');
  expect(await storedStage(older)).toBe('worker');

  // Its own Prologue chapter cannot regress the slot either, and the stale run keeps playing.
  await skipIntro(older);
  await expect(cutscene(older)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(older)).toHaveAttribute('data-load', 'ready');
  await expect(notice(older)).toBeVisible();
  expect(await storedStage(older)).toBe('worker');
  await older.screenshot({ path: info.outputPath('stale-tab-ru-1366x768.png') });

  // A reload resumes the newer chapter.
  await reloadGame(older);
  await expect(older.locator('#continue')).toBeVisible();
  await older.locator('#continue').click();
  await expect(cutscene(older)).toHaveAttribute('data-scene', 'worker');
  await expect(notice(older)).toHaveCount(0);
});

test('a completed campaign stays cleared when an outdated tab tries to restore it', async ({ context }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route');
  test.setTimeout(180_000);
  const older = await context.newPage();
  const newer = await context.newPage();
  for (const page of [older, newer]) await seedCampaign(page, 'epilogue');
  await openGame(older);
  await openGame(newer);

  // The newer tab finishes the run: the checkpoint is cleared.
  await newer.bringToFront();
  await continueThroughScene(newer, 'epilogue');
  await expect(body(newer)).toHaveAttribute('data-screen', 'completed');
  expect(await storedStage(newer)).toBeNull();
  await expect(notice(newer)).toHaveCount(0);

  // The outdated tab's New Game and its Prologue chapter cannot restore the finished run.
  await older.bringToFront();
  await older.locator('#new-game').click();
  await older.locator('#confirm-new-game').click();
  await expect(body(older)).toHaveAttribute('data-screen', 'intro');
  await skipIntro(older);
  await expect(cutscene(older)).toHaveAttribute('data-scene', 'prologue');
  await expect(notice(older)).toHaveText('В другой вкладке сохранена более новая глава — эта не записана. После перезагрузки сохранения не будет.');
  expect(await storedStage(older)).toBeNull();

  // After a reload the menu offers no Continue at all.
  await reloadGame(older);
  await expect(older.locator('#continue')).toHaveCount(0);
  await expect(older.locator('#new-game')).toBeVisible();
});

test('a failed checkpoint write keeps the run playable and says what a reload resumes', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedCampaign(page, 'prologue');
  await failCampaignWrites(page);
  await openGame(page);

  // The next chapter boundary cannot be committed; the previous checkpoint survives.
  await setWriteFailure(page, true);
  await continueThroughScene(page, 'prologue');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(notice(page)).toBeVisible();
  await expect(notice(page)).toHaveText('Глава не сохранена. После перезагрузки продолжится глава «Пролог».');
  expect(await storedStage(page)).toBe('prologue');
  await page.screenshot({ path: info.outputPath('save-failed-ru-1366x768.png') });

  // The chapter keeps playing and Continue reopens it from the menu.
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await exitChapterToMenu(page);
  await expect(page.locator('#continue')).toBeVisible();
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');

  // The reload reaches the chapter that was durable, not the one that failed.
  await reloadGame(page);
  await expect(page.locator('#continue')).toBeVisible();
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');

  // With storage back the next successful save clears the failure.
  await setWriteFailure(page, false);
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(notice(page)).toHaveCount(0);
  expect(await storedStage(page)).toBe('worker');
});

test('the checkpoint notice is localized in English', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop route');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedCampaign(page, 'prologue');
  await failCampaignWrites(page);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.locale', 'en'));
  await openGame(page);

  await setWriteFailure(page, true);
  await continueThroughScene(page, 'prologue');
  await expect(notice(page)).toHaveText('The chapter was not saved. After a reload the game continues from the “Prologue” chapter.');
  await page.screenshot({ path: info.outputPath('save-failed-en-1366x768.png') });
});
