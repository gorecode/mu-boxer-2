import { expect, test, type Locator, type Page } from '@playwright/test';

// The check reads model state and HUD text only, so the reduced raster is enough.
const REDUCED = '?renderScale=0.25';

async function begin(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-22T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-22T10:00:00Z'));
  await page.locator('#lineup-p2').selectOption('officer');
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'true');
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'officer');
}
const attr = async (arena: Locator, key: string): Promise<string> => (await arena.getAttribute(`data-${key}`)) ?? '';

/** Runs the paused clock in short slices until the Officer's aiming execution is live. */
async function waitForAim(page: Page, arena: Locator): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if (await attr(arena, 'worker-action') === 'shot') return;
    await page.clock.runFor(25);
  }
  throw new Error('the Officer never started the shot windup');
}

test('a standing dummy switch during the aim spends no round and deals no damage', async ({ page }) => {
  await begin(page);
  const arena = page.locator('#arena');
  await page.locator('#training-dummy').selectOption('cpu');
  await waitForAim(page, arena);
  expect(await attr(arena, 'worker-ammo')).toBe('6');
  await page.locator('#training-dummy').selectOption('idle');
  await expect(arena).toHaveAttribute('data-worker-action', '');
  await page.clock.runFor(1200);
  await expect(arena).toHaveAttribute('data-worker-ammo', '6');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await expect(arena).toHaveAttribute('data-worker-action', '');
});

test('a dummy switch after the release keeps the spent round and the landed damage', async ({ page }) => {
  await begin(page);
  const arena = page.locator('#arena');
  await page.locator('#training-dummy').selectOption('cpu');
  for (let i = 0; i < 160; i++) {
    if (await attr(arena, 'worker-ammo') === '5') break;
    await page.clock.runFor(25);
  }
  expect(await attr(arena, 'worker-ammo')).toBe('5');
  // The switch lands while the released bullet is still in the air: the fixed
  // flight is independent of the aiming pose and still arrives (#732).
  await page.locator('#training-dummy').selectOption('idle');
  await expect(arena).toHaveAttribute('data-worker-action', '');
  for (let i = 0; i < 120; i++) {
    if ((await page.locator('#player-hp').textContent())?.startsWith('150 /') === true) break;
    await page.clock.runFor(25);
  }
  await expect(page.locator('#player-hp')).toHaveText('150 / 200');
  await page.clock.runFor(1200);
  await expect(arena).toHaveAttribute('data-worker-ammo', '5');
  await expect(page.locator('#player-hp')).toHaveText('150 / 200');
});
