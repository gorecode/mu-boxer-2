import { expect, test } from '@playwright/test';
import { arena, beatOfficerWithPad, body, button, closeDistance, duration, installPad, openGame, press, winAngelikaWithPad, winAnimatorWithPad, winGrandmaWithPad, winWithPad } from './gamepad-helpers.ts';

test('the main route is playable with the pad alone: intro, menu, loss, retry, the released real fights, the temporary dummy and the finale', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  // The defender-side budget (#818) ends the pad's no-gap jab chains in terminal
  // knockdowns and protected hand-backs, so the route spends more simulation on the
  // same story; the wall-time budget follows the intended behavior, not the old pace.
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  // Only input, state attributes and transitions are asserted here; the CSS
  // geometry is unchanged. The route plays the Warmup profile like the full
  // keyboard run: the route contract is pad-only input, not combat difficulty.
  await openGame(page, { renderScale: 0.25, difficulty: 'warmup' });

  await press(page, 0); // selects the controller; the press is consumed
  await expect(page.locator('#game-pad-status')).toContainText('XBOX');
  await expect(page.locator('#game-pad-status')).not.toContainText('D-PAD');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('.game-menu').screenshot({ path: info.outputPath('gamepad-menu.png') });
  await expect(page.locator('#new-game')).toBeFocused(); // the title screen opens selected
  await press(page, 13);
  await expect(page.locator('#versus')).toBeFocused();
  await press(page, 13);
  await expect(page.locator('#practice')).toBeFocused();
  await press(page, 12);
  await expect(page.locator('#versus')).toBeFocused();
  await press(page, 12);
  await expect(page.locator('#new-game')).toBeFocused();

  await button(page, 0, true); // South, held: the default menu action fires once
  await page.clock.runFor(500);
  await button(page, 0, false);
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'intro');
  await button(page, 0, true); // a hold on the intro skips only the backstory
  await page.clock.runFor(820);
  await button(page, 0, false);
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'prologue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.fastForward(duration('prologue') + 500);
  await page.clock.runFor(50);
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.fastForward(duration('worker') + 500);
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-render-scale', '0.25');

  let damaged = false;
  for (let i = 0; i < 12 && !damaged; i++) {
    await closeDistance(page, 200);
    await press(page, 2);
    await page.clock.runFor(650);
    damaged = Number(await page.locator('#worker-health').getAttribute('aria-valuenow')) < 240;
  }
  expect(damaged).toBe(true);

  // A real pad-only loss opens no next chapter; South on the result retries the same stage.
  // The Warmup profile paces the CPU slower, so the idle loss needs more clock.
  const token = Number(await body(page).getAttribute('data-token'));
  for (let i = 0; i < 40 && await arena(page).getAttribute('data-phase') === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await press(page, 13);
  await expect(page.locator('#fight-quit')).toBeFocused();
  await press(page, 12);
  await expect(page.locator('#restart')).toBeFocused();
  await press(page, 0);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(token + 1);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await winWithPad(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await press(page, 0);
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'precinct');

  for (const stage of ['precinct', 'animator', 'slider', 'service', 'queue', 'bandit'] as const) {
    await expect(body(page)).toHaveAttribute('data-stage', stage);
    await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
    await page.clock.fastForward(duration(stage) + 500);
    await page.clock.runFor(50);
    if (stage === 'precinct') {
      await expect(body(page)).toHaveAttribute('data-screen', 'fight');
      await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
      await page.clock.runFor(1800);
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
      // The campaign CPU opens inside his shot band and fires while the pad
      // Boxer wins the round (#521, #732).
      await beatOfficerWithPad(page);
      await expect(arena(page)).toHaveAttribute('data-phase', 'win');
      await expect(arena(page)).not.toHaveAttribute('data-worker-ammo', '6');
      await press(page, 0);
    } else if (stage === 'animator' || stage === 'slider' || stage === 'service' || stage === 'queue') {
      // The released Animator (#858), Slider (#943), Angelika (#1090) and
      // Grandma (#1020) chapters are real fights: the pad Boxer beats the named CPU.
      const opponentId = stage === 'service' ? 'angelika' : stage === 'queue' ? 'grandma' : stage;
      await expect(body(page)).toHaveAttribute('data-screen', 'fight');
      await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', opponentId);
      await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
      await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
      await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
      await page.clock.runFor(1800);
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
      if (stage === 'service') await winAngelikaWithPad(page);
      else if (stage === 'queue') await winGrandmaWithPad(page);
      else await winAnimatorWithPad(page);
      await expect(arena(page)).toHaveAttribute('data-phase', 'win');
      await expect(body(page)).toHaveAttribute('data-result', 'win');
      await press(page, 0);
    } else {
      await expect(body(page)).toHaveAttribute('data-screen', 'fight');
      await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'story-dummy');
      await expect(page.locator('#game-fight')).toHaveAttribute('data-temporary', 'true');
      await expect(page.locator('#fight-temporary-opponent')).toHaveText('Временный противник: манекен');
      await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
      await page.clock.runFor(1800);
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
      await winWithPad(page);
      await expect(arena(page)).toHaveAttribute('data-phase', 'win');
      await expect(body(page)).toHaveAttribute('data-result', 'win');
      await press(page, 0);
    }
  }
  await expect(body(page)).toHaveAttribute('data-stage', 'epilogue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.fastForward(duration('epilogue') + 500);
  await page.clock.runFor(50);
  await expect(body(page)).toHaveAttribute('data-screen', 'completed');
  await press(page, 0);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  expect(errors).toEqual([]);
});
