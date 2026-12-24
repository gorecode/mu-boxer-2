import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';

const origin = harness.previewBase;
const gameUrl = `${origin}/game.html?renderScale=0.25`;
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const arena = (page: Page) => page.locator('#arena');
const temporaryLabel = (page: Page) => page.locator('#fight-temporary-opponent');
const LABEL: Record<'ru' | 'en', string> = {
  ru: 'Временный противник: манекен',
  en: 'Temporary opponent: dummy',
};

async function openSeeded(page: Page, locale: 'ru' | 'en' = 'ru', stage: 'bandit' = 'bandit'): Promise<void> {
  await page.addInitScript(({ locale, stage }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'warmup', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage }));
  }, { locale, stage });
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function enterTemporaryFight(page: Page, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бандит');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-temporary', 'true');
  await expect(temporaryLabel(page)).toHaveText(LABEL[locale]);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.clock.runFor(50);
}

async function expectLabelReadableAndClear(page: Page, locale: 'ru' | 'en', context: string): Promise<void> {
  await expect(temporaryLabel(page), `${context}: label visible`).toBeVisible();
  await expect(temporaryLabel(page), `${context}: label copy`).toHaveText(LABEL[locale]);
  const metrics = await page.evaluate(() => {
    const label = document.querySelector<HTMLElement>('#fight-temporary-opponent');
    if (!label) return null;
    const rect = label.getBoundingClientRect();
    const style = getComputedStyle(label);
    const overlaps = (a: DOMRect, b: DOMRect): boolean =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const protectedSelectors = [
      '.game-fight .hud', '.game-fight .arena-shell', '.game-fight #pause',
      '.game-fight [data-input="right"]', '.game-fight [data-input="light"]', '.touch-controls',
    ];
    const collisions = protectedSelectors.filter((selector) => {
      const target = document.querySelector(selector);
      if (!target) return false;
      const box = target.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return false;
      return overlaps(rect, box);
    });
    const toolbar = label.closest('.toolbar')?.getBoundingClientRect() ?? null;
    return {
      text: label.textContent,
      fontSize: Number.parseFloat(style.fontSize),
      inViewport: rect.left >= -0.5 && rect.top >= -0.5 && rect.right <= innerWidth + 0.5 && rect.bottom <= innerHeight + 0.5,
      insideToolbar: !!toolbar && rect.left >= toolbar.left - 0.5 && rect.right <= toolbar.right + 0.5
        && rect.top >= toolbar.top - 0.5 && rect.bottom <= toolbar.bottom + 0.5,
      unclipped: label.scrollWidth <= label.clientWidth + 1 && label.scrollHeight <= label.clientHeight + 1,
      collisions,
      overflowX: document.documentElement.scrollWidth > innerWidth,
      rect: { width: rect.width, height: rect.height },
    };
  });
  expect(metrics, `${context}: label exists`).not.toBeNull();
  expect(metrics!.text, `${context}: label text`).toBe(LABEL[locale]);
  expect(metrics!.fontSize, `${context}: readable label size`).toBeGreaterThanOrEqual(11);
  expect(metrics!.inViewport, `${context}: label inside viewport`).toBe(true);
  expect(metrics!.insideToolbar, `${context}: label not clipped by toolbar`).toBe(true);
  expect(metrics!.unclipped, `${context}: label text not clipped`).toBe(true);
  expect(metrics!.collisions, `${context}: label does not cover HUD, input or pause`).toEqual([]);
  expect(metrics!.overflowX, `${context}: no horizontal page overflow`).toBe(false);
}

async function expectReachableInViewport(page: Page, selector: string): Promise<void> {
  const reachable = await page.locator(selector).evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1
      && !!hit && (hit === element || element.contains(hit));
  });
  expect(reachable, `${selector} is inside the viewport and reachable`).toBe(true);
}

async function waitForPhase(page: Page, phases: readonly string[], limitMs: number): Promise<string> {
  for (let elapsed = 0; elapsed < limitMs; elapsed += 2000) {
    const phase = (await arena(page).getAttribute('data-phase')) ?? '';
    if (phases.includes(phase)) return phase;
    await page.clock.runFor(2000);
  }
  return (await arena(page).getAttribute('data-phase')) ?? '';
}

test('the temporary opponent label stays readable and clear, pause works, and an idle timeout is a retryable draw', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await openSeeded(page, 'ru');
  await enterTemporaryFight(page, 'ru');

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
    { width: 844, height: 390 },
    { width: 683, height: 384 },
  ]) {
    await resize(page, viewport.width, viewport.height);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await expectLabelReadableAndClear(page, 'ru', `${viewport.width}x${viewport.height}`);
    if (viewport.width === 390) {
      await page.screenshot({ path: info.outputPath('temporary-label-390x844-ru.png') });
    }
    if (viewport.width === 844) {
      await page.screenshot({ path: info.outputPath('temporary-label-844x390-ru.png') });
    }
  }

  // Back on a small portrait screen: pause/resume by keyboard keeps the label,
  // and the touch primary controls are real hit targets beside it.
  await resize(page, 390, 844);
  await expectReachableInViewport(page, '.game-fight [data-input="right"]');
  await expectReachableInViewport(page, '.game-fight [data-input="light"]');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expectLabelReadableAndClear(page, 'ru', 'paused 390x844');
  await expectReachableInViewport(page, '#resume');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // Make no contact at all: the passive dummy's lower max HP must not hand the
  // player a free win on the real round timer; the result is a retryable draw.
  const phase = await waitForPhase(page, ['draw'], 120_000);
  expect(phase).toBe('draw');
  await expect(body(page)).toHaveAttribute('data-result', 'draw');
  await expect(page.locator('#result-card')).toBeVisible();
  await expect(page.locator('#result-label')).toHaveText('ВРЕМЯ ВЫШЛО');
  await expect(page.locator('#result-title')).toHaveText('ОБА ПРИ СВОЁМ.');
  await expect(page.locator('#fight-continue')).toBeHidden();
  await expect(page.locator('#restart')).toBeVisible();
  await expect(page.locator('#fight-quit')).toBeVisible();
  await expectReachableInViewport(page, '#restart');
  await expectReachableInViewport(page, '#fight-quit');
  await expect(temporaryLabel(page)).toHaveText(LABEL.ru);
  await page.screenshot({ path: info.outputPath('temporary-timeout-draw-390x844-ru.png') });

  const token = Number(await body(page).getAttribute('data-token'));
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(token + 1);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бандит');
  await expect(temporaryLabel(page)).toHaveText(LABEL.ru);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await expect(page.locator('#worker-hp')).toHaveText('90 / 90');
  await expect(page.locator('#timer')).toHaveText('90');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-worker-pose', '0');
  expect(errors).toEqual([]);
});

test('the temporary opponent label is localized in English and stays clear on phone and short landscape', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 320, height: 568 });
  await openSeeded(page, 'en');
  await expect(page.locator('#continue')).toHaveText('Continue');
  await enterTemporaryFight(page, 'en');
  for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }, { width: 1366, height: 768 }]) {
    await resize(page, viewport.width, viewport.height);
    await expectLabelReadableAndClear(page, 'en', `en ${viewport.width}x${viewport.height}`);
    if (viewport.width === 320) await page.screenshot({ path: info.outputPath('temporary-label-320x568-en.png') });
  }
  await resize(page, 844, 390);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#pause-card h2')).toHaveText('Paused');
  await expectLabelReadableAndClear(page, 'en', 'en paused 844x390');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.screenshot({ path: info.outputPath('temporary-label-844x390-en.png') });
  expect(errors).toEqual([]);
});

test('a temporary Story art-load failure keeps the authored fight, retries the same arena and never advances', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story host');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let failPlate = true;
  await page.route('**/art/fight/mfc-manager-office.webp', route => failPlate ? route.abort() : route.continue());
  await page.setViewportSize({ width: 390, height: 844 });
  await openSeeded(page, 'ru');
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  await expect(body(page)).toHaveAttribute('data-load', 'error');
  await expect(body(page)).toHaveAttribute('data-result', '');
  await expect(body(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('#game-scene')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#quit')).toBeVisible();
  await expectReachableInViewport(page, '#retry');
  await expectReachableInViewport(page, '#quit');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бандит');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'story-dummy');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-temporary', 'true');
  await page.screenshot({ path: info.outputPath('temporary-art-error-390x844-ru.png') });

  const failedToken = Number(await body(page).getAttribute('data-token'));
  failPlate = false;
  await page.locator('#retry').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(failedToken + 1);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  await expect(temporaryLabel(page)).toHaveText(LABEL.ru);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бандит');
  await expect(body(page)).toHaveAttribute('data-result', '');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.screenshot({ path: info.outputPath('temporary-art-retry-390x844-ru.png') });
  expect(errors).toEqual([]);
});

test('a temporary Story load error exits to the menu without launching the next stage', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story host');
  test.setTimeout(120_000);
  await page.route('**/art/fight/mfc-manager-office.webp', route => route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await openSeeded(page, 'ru');
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-load', 'error');
  await expect(body(page)).toHaveAttribute('data-result', '');
  await expectReachableInViewport(page, '#quit');
  await page.locator('#quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(cutscene(page)).toHaveCount(0);
  await expect(page.locator('#continue')).toBeVisible();
  const stored = await page.evaluate(() => localStorage.getItem('mu-boxer.campaign'));
  expect(stored).toBe(JSON.stringify({ version: 1, stage: 'bandit' }));
});
