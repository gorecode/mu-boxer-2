import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';

const origin = harness.previewBase;
const gameUrl = `${origin}/game.html`;
const fightUrl = `${origin}/fight.html`;
const num = async (page: Page, key: string) => Number(await page.locator('#arena').getAttribute(`data-${key}`));
const duration = (id: string) => scenes.find((scene) => scene.id === id)!.duration;

async function openGame(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
}

/** Starts a run from the initial menu and plays the opening scenes up to the real fight. */
async function reachFight(page: Page, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  await openGame(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  if (locale === 'en') {
    await page.locator('#settings').click();
    await page.locator('#settings-lang-en').click();
    await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#settings-back').click();
    await expect(page.locator('#settings')).toBeFocused();
  }
  await page.locator('#new-game').click();
  await skipIntro(page);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'prologue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
  await page.clock.runFor(duration('worker') + 500);
  await expect(page.locator('#arena')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
}

async function openFight(page: Page, startText = 'НАЧАТЬ БОЙ →'): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-21T09:00:00Z') });
  await page.goto(fightUrl);
  await expect(page.locator('#start')).toHaveText(startText);
  await page.clock.pauseAt(new Date('2026-11-21T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
}

test('game shell starts in russian, switches to english in Settings, survives reload and switches back', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openGame(page);
  await expect(page.locator('#new-game')).toHaveText('Начать игру');
  await expect(page.locator('#game-sound')).toHaveCount(0);
  await expect(page.locator('#lang-en')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

  await page.locator('#settings').click();
  await expect(page.locator('#settings-lang-ru')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-sound-label')).toHaveText('ЗВУК');
  await expect(page.locator('#settings-sound')).toHaveText('ВКЛ');
  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-tab-game')).toHaveText('GAME');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.locator('#settings-back').click();
  await expect(page.locator('#new-game')).toHaveText('New game');
  await expect(page.locator('#backstory')).toHaveText('Backstory');

  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('#new-game')).toHaveText('New game');

  await page.locator('#settings').click();
  await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-lang-ru').click();
  await page.locator('#settings-back').click();
  await expect(page.locator('#new-game')).toHaveText('Начать игру');
  await expect(page.locator('#backstory')).toHaveText('Предыстория');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  expect(errors).toEqual([]);
});

test('a fight started from the english Settings keeps hp, timer and token through pause', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await reachFight(page, 'en');
  const arena = page.locator('#arena');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('BOXER');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  const token = await page.locator('body').getAttribute('data-token');
  const hp = await page.locator('#player-hp').textContent();
  const timer = await page.locator('#timer').textContent();
  const playerX = await num(page, 'player-x');

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#pause-card h2')).toHaveText("DON'T GO FAR.");
  await expect(page.locator('#pause-card p')).toHaveText('The fight is paused.');
  await expect(page.locator('#resume')).toHaveText('RESUME');
  // The panel that used to flip language and sound from the pause overlay is gone.
  await expect(page.locator('#game-sound')).toHaveCount(0);
  await expect(page.locator('#lang-en')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('fight-pause-en.png'), fullPage: true });

  expect(await page.locator('body').getAttribute('data-token')).toBe(token);
  expect(await page.locator('#player-hp').textContent()).toBe(hp);
  expect(await page.locator('#timer').textContent()).toBe(timer);
  expect(await num(page, 'player-x')).toBe(playerX);
  expect(await page.locator('body').getAttribute('data-stage')).toBe('worker');

  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card h2')).toHaveText("DON'T GO FAR.");
  expect(errors).toEqual([]);
});

test('a finished fight result re-renders in english without a new fight', async ({ page }, info) => {
  test.setTimeout(120_000);
  await openFight(page);
  const arena = page.locator('#arena');
  const ended = async (): Promise<boolean> => ['win', 'loss', 'draw'].includes(await arena.getAttribute('data-phase') ?? '');
  for (let i = 0; i < 300 && !await ended(); i++) await page.clock.runFor(200);
  await expect(arena).toHaveAttribute('data-phase', 'loss');
  await expect(page.locator('#result-card')).toBeVisible();
  await expect(page.locator('#result-label')).toHaveText('БОЙ ОКОНЧЕН');
  await expect(page.locator('#result-copy')).toContainText('лопаты');
  const token = await page.locator('body').getAttribute('data-token');

  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#result-label')).toHaveText('THE FIGHT IS OVER');
  await expect(page.locator('#result-title')).toHaveText('THE WRONG ARGUMENT.');
  await expect(page.locator('#result-copy')).toHaveText('The shovel had arguments of its own. Try blocking and countering.');
  await expect(page.locator('#result-stats')).toContainText('FIGHT TIME');
  await expect(page.locator('#restart')).toHaveText('ONE MORE');
  await expect(page.locator('#fight-quit')).toBeHidden();
  await page.screenshot({ path: info.outputPath('fight-result-en.png'), fullPage: true });
  expect(await page.locator('body').getAttribute('data-token')).toBe(token);
  await expect(page.locator('#player-hp')).toHaveText('0 / 200');

  await page.locator('#fight-lang-ru').click();
  await expect(page.locator('#result-label')).toHaveText('БОЙ ОКОНЧЕН');
});
test('standalone fight.html localizes hud, touch labels and instructions, persists the choice', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(fightUrl);
  await expect(page.locator('#intro-card h1')).toContainText('ПРИДЁТСЯ');
  await expect(page.locator('.touch-controls [data-input="light"]')).toHaveText('УДАР');
  await expect(page.locator('.instructions .tactics .control-title')).toHaveText('КАК РАБОТАЕТ БЛОК');

  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#intro-card h1')).toContainText('TIME TO');
  await expect(page.locator('#intro-card span.eyebrow')).toHaveText('THE YARD BY THE PRECINCT');
  await expect(page.locator('#intro-copy')).toContainText('Дверь рядом');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('BOXER');
  await expect(page.locator('.guard-meter-label span').first()).toHaveText('GUARD');
  await expect(page.locator('.touch-controls [data-input="light"]')).toHaveText('STRIKE');
  await expect(page.locator('.instructions .tactics .control-title')).toHaveText('HOW BLOCKING WORKS');
  await expect(page.locator('.instructions #block-help')).toContainText('Hold L or the BLOCK button');
  await expect(page.locator('#fullscreen')).toHaveText('FULLSCREEN ↗');
  await expect(page.locator('#fight-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: info.outputPath('fight-page-en.png'), fullPage: true });

  await openFight(page, 'START THE FIGHT →');
  await expect(page.locator('#intro-card h1')).toContainText('TIME TO');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card h2')).toHaveText("DON'T GO FAR.");

  await page.locator('#fight-lang-ru').click();
  await expect(page.locator('#pause-card h2')).toHaveText('НЕ РАСХОДИТЬСЯ.');
  expect(errors).toEqual([]);
});

test('unavailable storage keeps the game running with the russian default', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  });
  await openGame(page);
  await expect(page.locator('#new-game')).toHaveText('Начать игру');
  await page.locator('#settings').click();
  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-tab-game')).toHaveText('GAME');
  await page.locator('#settings-back').click();
  await expect(page.locator('#new-game')).toHaveText('New game');
});
