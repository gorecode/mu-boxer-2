import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const number = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));

async function openGame(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'warmup', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${origin}/game.html`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

/** The real story route through the intro, the Worker chapter and the precinct cutscene. */
async function reachWorkerFight(page: Page): Promise<void> {
  await openGame(page);
  await page.locator('#new-game').click();
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** Walks the Boxer in with real key input and throws jabs until the round result appears. */
async function winWithKeys(page: Page): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (await arena(page).getAttribute('data-phase') !== 'fighting') break;
    const px = await number(page, 'player-x'), wx = await number(page, 'worker-x');
    await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
    if (Math.abs(px - wx) > 200) {
      await page.keyboard.down(wx > px ? 'KeyD' : 'KeyA');
      await page.clock.runFor(140);
    } else {
      await page.keyboard.press('KeyJ');
      await page.clock.runFor(220);
    }
  }
  await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
  await page.clock.runFor(3000);
}

async function reachOfficerFight(page: Page): Promise<void> {
  await reachWorkerFight(page);
  await winWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await page.locator('#fight-continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

test('the campaign route opens the real Officer fight: both idle cels, hit, win and the Animator chapter', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard story route with canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await reachOfficerFight(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await expect(page.locator('.worker-hud strong')).toHaveText('УЧАСТКОВЫЙ');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await expect(page.locator('#arena')).toHaveAttribute('aria-label', 'Бой с Участковым.');

  // Both approved idle cels are live on the same fight clock: 730 ms then 590 ms.
  await expect(arena(page)).toHaveAttribute('data-worker-idle-cel', '0');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-cel-1.png') });
  await page.screenshot({ path: info.outputPath('officer-cel-1-full.png') });
  await page.clock.runFor(800);
  await expect(arena(page)).toHaveAttribute('data-worker-idle-cel', '1');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-cel-3.png') });
  await page.screenshot({ path: info.outputPath('officer-cel-3-full.png') });
  await page.clock.runFor(520);
  await expect(arena(page)).toHaveAttribute('data-worker-idle-cel', '0');

  // Pause freezes the same simulation clock; resume clears the held input and continues.
  const before = await number(page, 'time');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.clock.runFor(500);
  expect(await number(page, 'time')).toBe(before);
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(200);
  expect(await number(page, 'time')).toBeGreaterThan(before);

  // Walk in and land a real jab: the Officer takes the hit without any voluntary answer.
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 40 && Math.abs(await number(page, 'player-x') - await number(page, 'worker-x')) > 200; i++) await page.clock.runFor(80);
  await page.keyboard.up('KeyD');
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(220);
  expect(await number(page, 'worker-hp')).toBeLessThan(240);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-hit.png') });
  await page.screenshot({ path: info.outputPath('officer-hit-full.png') });

  await winWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#result-copy')).toHaveText('Участковый больше не возражал.');
  expect(await page.locator('#player-hp').textContent()).toBe('200 / 200');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-result.png') });
  await page.screenshot({ path: info.outputPath('officer-result-full.png') });

  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'animator');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'animator');
  await page.screenshot({ path: info.outputPath('animator-chapter-full.png') });
  expect(errors).toEqual([]);
});

test('an Officer art failure keeps the recovery card and the normal retry loads the same fight', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'story route recovery contract');
  test.setTimeout(240_000);
  await reachWorkerFight(page);
  await winWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await page.locator('#fight-continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');

  // The Officer's second cel fails only on the first fight load; the retry passes.
  let failed = false;
  await page.route('**/art/fight/officer-1.webp', async route => {
    if (failed) { await route.continue().catch(() => undefined); return; }
    failed = true;
    await route.abort();
  });
  await skipIntro(page);
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#quit')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');

  await page.locator('#retry').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-worker-idle-cel', '0');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-recovery.png') });
});
