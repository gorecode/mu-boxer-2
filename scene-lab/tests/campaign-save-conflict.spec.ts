import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { campaignStorageKey, encodeCampaign } from '../src/game/campaign.ts';
import type { StageId } from '../src/game/route.ts';
import { harness } from '../browser-harness.ts';

/**
 * Issue #941: the one save slot keeps the newest valid checkpoint. A page that
 * could not commit says what a reload will resume, and a page holding an older
 * view cannot regress, clear or restore a slot another page advanced. Every
 * chapter boundary here is a pure scene (Prologue → Worker, Epilogue →
 * completion), so the real route runs without a fight.
 */
const origin = harness.previewBase;
const gameUrl = () => `${origin}/game.html?renderScale=0.25`;
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const notice = (page: Page) => page.locator('#game-save-notice');

const storedStage = (page: Page): Promise<string | null> =>
  page.evaluate(key => {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    try { return (JSON.parse(raw) as { stage?: string | null }).stage ?? null; } catch { return null; }
  }, campaignStorageKey);

/**
 * Seeds the slot for the first document load of this page only: the script
 * replays on every navigation, so a session guard keeps a reload from
 * overwriting whatever the running game wrote.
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

async function openGame(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl());
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function reloadGame(page: Page): Promise<void> {
  await page.reload();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.clock.install({ time: new Date('2026-01-01T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T10:00:00Z'));
}

/** Continues into the saved chapter and plays its opening scene out through the hold gesture. */
async function continueThroughScene(page: Page, stage: string): Promise<void> {
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', stage);
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
}

/** Leaves the open chapter through its own pause card. */
async function exitChapterToMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('#cutscene-menu')).toBeVisible();
  await page.locator('#cutscene-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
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

  // The newer tab reaches the Worker chapter and commits it.
  await newer.bringToFront();
  await continueThroughScene(newer, 'prologue');
  await expect(body(newer)).toHaveAttribute('data-stage', 'worker');
  expect(await storedStage(newer)).toBe('worker');
  await expect(notice(newer)).toHaveCount(0);

  // The older tab still holds the Prologue view: its confirmed New Game cannot clear the newer checkpoint.
  await older.bringToFront();
  await older.locator('#new-game').click();
  await expect(older.locator('#confirm-new-game')).toBeVisible();
  await older.locator('#confirm-new-game').click();
  await expect(body(older)).toHaveAttribute('data-screen', 'intro');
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
