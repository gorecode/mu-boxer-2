import { expect, test } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';
import { waitFighting, waitNextLaunch } from './versus-ko-drive.ts';

// The contract-verdict acceptance route (#717, #805): one short real Versus
// fight reached through the production menu. The visit enters via Play
// Together → Against CPU, explicitly selects Boxer for the keyboard seat and
// the Worker CPU opponent, asserts the live lineup and controller assignment,
// accepts real keyboard input and observes the Versus result board — inside
// the same shard run.
const origin = harness.previewBase;

test('the versus route launches boxer versus worker, accepts keyboard input and reaches a knockout', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  })));
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
  // The production journey: the menu's Play Together opens the Versus select.
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  // The keyboard seat joins and explicitly picks Boxer; the CPU pick stage
  // then explicitly selects the Worker opponent. A wrong fighter fails here.
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  // The live round launches with the selected lineup and the mixed controllers.
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena).toHaveAttribute('data-worker-character', 'worker');
  const fight = page.locator('.versus-fight');
  // The live controller assignment: the keyboard owns seat p1 and the CPU seat
  // holds no device. A wrong controller fails here.
  await expect(fight).toHaveAttribute('data-p1-device', 'keys-p1');
  await expect(fight).toHaveAttribute('data-p2-device', '');
  await expect(fight).toHaveAttribute('data-p2-controller', 'ai');
  await expect(page.locator('#versus-devices')).toHaveText('Клавиатура 1 · CPU');
  // The CPU seat acts on its own before any further input.
  const workerX = () => arena.getAttribute('data-worker-x');
  const cpuX = await workerX();
  let cpuActed = false;
  for (let i = 0; i < 300 && !cpuActed; i++) {
    await page.clock.runFor(250);
    cpuActed = (await workerX()) !== cpuX;
  }
  expect(cpuActed, 'the CPU Worker moves without any p2 input').toBe(true);
  // The real keyboard controller: the walk key moves the boxer on the fight
  // clock and the light attack key starts a real action. The walk steps away
  // from the CPU so a first lunge cannot cancel the probe.
  await page.locator('#arena').focus();
  const startX = Number(await arena.getAttribute('data-player-x'));
  await page.keyboard.down('a'); await page.clock.runFor(600); await page.keyboard.up('a');
  expect(Number(await arena.getAttribute('data-player-x'))).toBeLessThan(startX);
  await expect.poll(async () => {
    await page.keyboard.press('j');
    await page.clock.runFor(60);
    return await arena.getAttribute('data-player-action');
  }, { message: 'the keyboard jab never started a real action', timeout: 10_000 }).toBe('jab');
  // The reached result: the CPU scores both rounds and the Versus match ends
  // on the real result board.
  for (let i = 0; i < 900 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(250);
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  const host = page.locator('.versus-fight');
  for (let i = 0; i < 500 && (await host.getAttribute('data-versus-phase')) !== 'result'; i++) await page.clock.runFor(250);
  await expect(host).toHaveAttribute('data-versus-phase', 'result');
  await expect(page.locator('#versus-result')).toBeVisible();
  await expect(page.locator('#versus-result-score')).toHaveText('0 : 2');
  await expect(page.locator('#versus-result-title')).toContainText('P2');
  expect(errors).toEqual([]);
});
