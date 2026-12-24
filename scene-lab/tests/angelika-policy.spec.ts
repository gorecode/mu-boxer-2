import { expect, test } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The real Story chapter host smoke for the named Angelika CPU policy (#1091):
 * the shipped `service` stage is still the staged `story-dummy` placeholder
 * until #1090, so the fixture upgrades only the encounter to the registered
 * `angelika` identity and mounts the production `FightScreen`. The real host
 * resolves the authored dressing-room arena and runs the named CPU policy,
 * which walks in and lands a grounded hit on the idle Boxer.
 */
const host = harness.devUrl('/tests/fixtures/angelika-service-story.html');

test('the real service Story host stages Angelika with the named CPU policy in the dressing room', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'story host smoke with clock control');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-24T09:00:00Z'));
  await page.goto(`${host}?difficulty=street&renderScale=0.25`);

  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'service');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena).toHaveAttribute('data-arena', 'dressing-room');
  await expect(arena).toHaveAttribute('data-opponent-character', 'angelika');
  expect(await page.evaluate(() => (window as unknown as { angelikaServiceStory: { stage(): { id: string; character: string | null; arena: string | null } } }).angelikaServiceStory.stage()))
    .toEqual({ id: 'service', character: 'angelika', arena: 'dressing-room' });

  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  const boxerHp0 = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
  let actionSeen = false;
  for (let i = 0; i < 140 && Number(await page.locator('#player-health').getAttribute('aria-valuenow')) === boxerHp0; i++) {
    await page.clock.runFor(50);
    actionSeen ||= (await arena.getAttribute('data-worker-action') ?? '') !== '';
  }
  const workerX = Number(await arena.getAttribute('data-worker-x'));
  const playerX = Number(await arena.getAttribute('data-player-x'));
  expect(actionSeen, 'the named Story CPU Angelika starts a grounded action').toBe(true);
  expect(Math.abs(workerX - playerX), 'the named Story CPU walked into its contact measure').toBeLessThan(200);
  expect(Number(await page.locator('#player-health').getAttribute('aria-valuenow')), 'the named Story CPU scores on the idle Boxer').toBeLessThan(boxerHp0);
  expect(errors).toEqual([]);
});
