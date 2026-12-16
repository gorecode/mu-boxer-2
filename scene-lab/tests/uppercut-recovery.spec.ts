import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Issue #817 Chrome witness: the grounded corner reproduction through the
 * ordinary Versus keyboard input. Boxer holds the cornered Worker at 200 px
 * with a real Down + Heavy uppercut, the first hit lands and launches the
 * Worker, then the Worker holds standing block through the extended recovery
 * and meets the next uppercut guard pose without losing more health.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, difficulty: 'street',
  dev: { showHitboxes: false, combatCameraEnabled: false },
});

const neutralKeys = async (page: Page, keys: string[]): Promise<void> => {
  for (const key of keys) await page.keyboard.up(key);
};

test('the grounded corner uppercut meets standing guard on the next ordinary input in Chrome', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'desktop two-keyboard-seat witness');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-16T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-16T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  for (let i = 0; i < 120 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();

  // Walk the second seat to the right wall, then bring the Boxer within 200 px.
  await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 120; i++) {
    await page.clock.runFor(20);
    if (await num(page, 'worker-x') >= 1385) break;
  }
  await page.keyboard.up('ArrowRight');
  await page.clock.runFor(60);
  expect(await num(page, 'worker-x')).toBeGreaterThanOrEqual(1384);
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 240; i++) {
    await page.clock.runFor(20);
    if ((await num(page, 'worker-x')) - (await num(page, 'player-x')) <= 200) break;
  }
  await page.keyboard.up('KeyD');
  await page.clock.runFor(80);
  const cornerGap = (await num(page, 'worker-x')) - (await num(page, 'player-x'));
  expect(cornerGap).toBeGreaterThanOrEqual(180);
  expect(cornerGap).toBeLessThanOrEqual(205);
  expect(await num(page, 'player-x')).toBeLessThan(await num(page, 'worker-x'));
  const openingHp = await hp(page, 'worker');
  expect(openingHp).toBe(240);

  // Ordinary Down + Heavy: the first uppercut lands and launches the Worker.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(50);
  await page.keyboard.up('KeyK');
  await page.keyboard.up('KeyS');
  let firstHit = false;
  for (let i = 0; i < 80; i++) {
    await page.clock.runFor(10);
    if (await hp(page, 'worker') === openingHp - 25) { firstHit = true; break; }
  }
  expect(firstHit, 'the first ordinary uppercut lands').toBe(true);
  expect(await attr(page, 'player-action')).toBe('upper');
  expect(await attr(page, 'worker-reaction')).toBe('launch');

  // After the first hit, hold the Worker's standing block through recovery.
  await page.keyboard.down('Numpad5');
  let actionCleared = false, guardReady = false;
  for (let i = 0; i < 220; i++) {
    await page.clock.runFor(20);
    if ((await attr(page, 'player-action')) === '') actionCleared = true;
    if ((await attr(page, 'worker-blocking')) === 'true' && (await attr(page, 'worker-reaction')) === '') guardReady = true;
    if (actionCleared && guardReady) break;
  }
  expect(actionCleared, 'the hit-stunned uppercut finishes its extended recovery').toBe(true);
  expect(guardReady, 'the held standing block becomes legal before the repeat').toBe(true);
  const hpAfterFirst = await hp(page, 'worker');
  expect(hpAfterFirst).toBe(openingHp - 25);

  // Repeat the ordinary Down + Heavy uppercut into the held standing guard.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(50);
  await page.keyboard.up('KeyK');
  await page.keyboard.up('KeyS');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'upper');
  let guarded = false;
  let witness: Record<string, string | number> = {};
  for (let i = 0; i < 100; i++) {
    await page.clock.runFor(10);
    if ((await attr(page, 'worker-reaction')) === 'guard' && (await attr(page, 'worker-blocking')) === 'true') {
      guarded = true;
      witness = {
        step: i,
        hp: await hp(page, 'worker'),
        playerAction: await attr(page, 'player-action'),
        playerReaction: await attr(page, 'player-reaction'),
        playerBlocking: await attr(page, 'player-blocking'),
        playerX: await attr(page, 'player-x'),
        workerX: await attr(page, 'worker-x'),
        workerAction: await attr(page, 'worker-action'),
        workerBlocking: await attr(page, 'worker-blocking'),
        workerReaction: await attr(page, 'worker-reaction'),
        gap: ((await num(page, 'worker-x')) - (await num(page, 'player-x'))).toFixed(1),
        time: await attr(page, 'time'),
        viewport: `${await page.evaluate(() => innerWidth)}x${await page.evaluate(() => innerHeight)}`,
        locale: 'ru',
      };
      const png = await page.screenshot({ path: info.outputPath('uppercut-corner-guard-1366x768-ru.png') });
      writeFileSync(info.outputPath('uppercut-corner-guard-witness.json'), JSON.stringify({ ...witness, cornerGap, openingHp, hitstopFreeHp: hpAfterFirst, pngBytes: png.length }, null, 2));
      break;
    }
  }
  expect(guarded, 'the repeated uppercut meets the standing guard').toBe(true);
  expect(witness.hp).toBe(hpAfterFirst);
  expect(witness.workerReaction).toBe('guard');
  expect(witness.workerBlocking).toBe('true');
  expect(witness.playerAction).toBe('upper');
  expect(witness.gap).toMatch(/1[89]\d|20\d/);
  await page.clock.runFor(1200);
  expect(await hp(page, 'worker'), 'the blocked repeat deals no damage').toBe(openingHp - 25);
  expect(await attr(page, 'player-action')).toBe('');
  await neutralKeys(page, ['Numpad5']);
  expect(errors).toEqual([]);
});
