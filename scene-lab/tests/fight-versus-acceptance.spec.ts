import { expect, test } from '@playwright/test';

// The contract-verdict acceptance route (#717): one short real Versus fight on
// the shipped default matchup. It walks the full player journey — expected
// lineup, real keyboard controller input, and a reached knockout result — so
// the aggregate verdict carries player-journey evidence from the same shard
// run instead of a separate browser pass.
const REDUCED = '?renderScale=0.25';

test('the versus route launches boxer versus worker, accepts keyboard input and reaches a knockout', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  const arena = page.locator('#arena');
  // Expected lineup: the shipped Boxer versus Worker matchup is armed before the launch.
  await expect(arena).toHaveAttribute('aria-label', 'Бой с Рабочим.');
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena).toHaveAttribute('data-opponent-character', 'worker');
  // The real keyboard controller: the walk key moves the boxer and the light
  // attack key starts a real action on the fight clock.
  await page.locator('#arena').focus();
  const startX = Number(await arena.getAttribute('data-player-x'));
  await page.keyboard.down('d'); await page.clock.runFor(600); await page.keyboard.up('d');
  expect(Number(await arena.getAttribute('data-player-x'))).toBeGreaterThan(startX);
  await expect.poll(async () => {
    await page.keyboard.press('j');
    await page.clock.runFor(60);
    return await arena.getAttribute('data-player-action');
  }, { message: 'the keyboard jab never started a real action', timeout: 10_000 }).not.toBe('');
  // The reached result: the versus fight runs to a real knockout of the player.
  for (let i = 0; i < 240 && await arena.getAttribute('data-phase') === 'fighting'; i++) await page.clock.runFor(200);
  await expect(arena).toHaveAttribute('data-phase', 'ending');
  await expect(arena).toHaveAttribute('data-ending', 'fall');
  await expect(page.locator('#player-hp')).toHaveText('0 / 200');
  await page.keyboard.press('j'); await page.keyboard.press('u');
  for (let i = 0; i < 40 && await arena.getAttribute('data-ending') === 'fall'; i++) await page.clock.runFor(50);
  await expect(arena).toHaveAttribute('data-ending', 'ko');
  await expect(page.locator('#ko-callout')).toHaveText('K.O.');
  await expect(page.locator('#ko-callout')).toBeVisible();
  expect(errors).toEqual([]);
});
