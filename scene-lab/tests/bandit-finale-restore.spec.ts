import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { origin,
  actionBecomes, actionClears, arena, attr, evidenceDir, hpBar, installClockOnce,
  keyboardSpecialChord, pauseClockAt, positionHumanGap, seedSettings, settleBoth, waitPhase,
} from './bandit-finale-helpers.ts';

test.use({ video: 'off' });

test('stand retry reset clears live phased specials, markers and spent can charge midway through action (#1131)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop retry reset route');
  test.setTimeout(360_000);
  const outDir = evidenceDir(info, 'retry-mid-phased');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedSettings(page, { difficulty: 'street', seed: 7711 });
  await installClockOnce(page);
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.locator('#lineup-p1').selectOption('bandit');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await pauseClockAt(page);
  await expect(page.locator('#training-mode')).not.toBeChecked();
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();

  const pauseRetry = async (): Promise<void> => {
    await page.keyboard.press('Escape');
    await waitPhase(page, 'paused');
    await page.locator('#pause-restart').click();
    await waitPhase(page, 'fighting');
    await expect(arena(page)).toHaveAttribute('data-player-action', '');
    await expect(arena(page)).toHaveAttribute('data-player-sky-landing', '');
    await expect(arena(page)).toHaveAttribute('data-side-throw', '');
    await expect(arena(page)).toHaveAttribute('data-transfer', '');
    await arena(page).focus();
  };

  // Case 1: Sky Belly airborne with locked floor marker -> retry clears flight, marker and elevation.
  await positionHumanGap(page, 330, 'player', 14);
  await keyboardSpecialChord(page, 'banditSkyBelly', 'p1');
  expect(await actionBecomes(page, 'player', 'banditSkyBelly'), 'Sky Belly starts on stand').toBe(true);
  for (let i = 0; i < 200 && (await attr(page, 'player-sky-landing')) === ''; i++) await page.clock.runFor(8);
  expect(await attr(page, 'player-sky-landing')).not.toBe('');
  await pauseRetry();
  expect(Number(await attr(page, 'player-y'))).toBe(0);

  // Case 2: Side Throw attached hold midway -> retry clears live hold and target state.
  await settleBoth(page);
  await positionHumanGap(page, 160, 'player', 10);
  await keyboardSpecialChord(page, 'banditSideThrow', 'p1');
  expect(await actionBecomes(page, 'player', 'banditSideThrow'), 'Side Throw starts on stand').toBe(true);
  for (let i = 0; i < 200 && (await attr(page, 'side-throw')) !== 'player>worker'; i++) await page.clock.runFor(8);
  expect(await attr(page, 'side-throw')).toBe('player>worker');
  await pauseRetry();
  expect(await hpBar(page, 'worker')).toBe(200);
  await page.screenshot({ path: path.join(outDir, 'retry-clears-hold-1366x768-ru.jpg'), type: 'jpeg', quality: 85 });

  // Case 3: Live Ground Wave floor hazard in flight -> retry clears live hazard and cooldown state.
  await settleBoth(page);
  await positionHumanGap(page, 520, 'player', 16);
  await keyboardSpecialChord(page, 'banditGroundWave', 'p1');
  expect(await actionBecomes(page, 'player', 'banditGroundWave'), 'Ground Wave starts on stand').toBe(true);
  for (let i = 0; i < 200 && Number(await attr(page, 'bandit-waves')) === 0; i++) await page.clock.runFor(16);
  expect(Number(await attr(page, 'bandit-waves')), 'live Ground Wave hazard emitted').toBeGreaterThanOrEqual(1);
  await pauseRetry();
  expect(Number(await attr(page, 'bandit-waves')), 'retry clears live floor wave hazards immediately').toBe(0);
  expect(errors).toEqual([]);
});


test('training save/load restores live phased Sky Belly marker and Side Throw hold with exact continuation (#1131)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop training moment save/load route');
  test.setTimeout(360_000);
  const outDir = evidenceDir(info, 'save-restore-phased');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedSettings(page, { difficulty: 'street', seed: 8811 });
  await installClockOnce(page);
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.locator('#lineup-p1').selectOption('bandit');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await pauseClockAt(page);
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#training-dummy').selectOption('idle');
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-training', 'true');
  await arena(page).focus();

  const openPanel = async (): Promise<void> => {
    const panel = page.locator('#training-panel');
    if (!(await panel.evaluate(el => (el as HTMLDetailsElement).open))) await page.locator('#training-panel summary').click();
  };
  await openPanel();

  // 1. Sky Belly locked marker save -> run live to landing -> load restores exact Y and locked X -> lands once (-14).
  await positionHumanGap(page, 330, 'player', 14);
  await keyboardSpecialChord(page, 'banditSkyBelly', 'p1');
  expect(await actionBecomes(page, 'player', 'banditSkyBelly'), 'Sky Belly starts in training').toBe(true);
  for (let i = 0; i < 200 && (await attr(page, 'player-sky-landing')) === ''; i++) await page.clock.runFor(8);
  await page.clock.runFor(60);
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const savedY = Number(await attr(page, 'player-y')), savedLock = await attr(page, 'player-sky-landing');
  expect(Number(savedY)).toBeGreaterThan(900);
  await page.locator('#training-save').click();
  await expect(page.locator('#training-load')).toBeEnabled();
  await page.locator('#training-freeze').click();
  await page.clock.runFor(1100);
  await page.locator('#training-load').click();
  await page.clock.runFor(40);
  expect(Number(await attr(page, 'player-y'))).toBeCloseTo(savedY, 0);
  expect(await attr(page, 'player-sky-landing')).toBe(savedLock);
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  await page.screenshot({ path: path.join(outDir, 'restored-sky-marker-1366x768-ru.jpg'), type: 'jpeg', quality: 85 });
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'false');
  const hpAfterLoad = await hpBar(page, 'worker');
  await actionClears(page, 'player');
  await page.clock.runFor(400);
  expect(hpAfterLoad - await hpBar(page, 'worker'), 'restored locked drop lands once for -14 HP').toBe(14);

  // 2. Side Throw attached hold save -> run live release (-16) -> load restores hold with 200 HP victim -> identical release once.
  await page.clock.runFor(500);
  await settleBoth(page);
  await positionHumanGap(page, 160, 'player', 8);
  await keyboardSpecialChord(page, 'banditSideThrow', 'p1');
  expect(await actionBecomes(page, 'player', 'banditSideThrow'), 'Side Throw starts in training').toBe(true);
  for (let i = 0; i < 200 && !((await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && Number(await attr(page, 'player-action-time')) >= 0.36); i++) await page.clock.runFor(8);
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const savedThrow = {
    live: await attr(page, 'side-throw'), released: await attr(page, 'side-throw-released'),
    wx: await attr(page, 'worker-x'), wy: await attr(page, 'worker-y'),
  };
  expect(savedThrow.live).toBe('player>worker');
  await page.locator('#training-save').click();
  await page.locator('#training-freeze').click();
  await page.clock.runFor(1600);
  expect(await hpBar(page, 'worker'), 'live release after hold save deals -16').toBeLessThan(200);
  await page.locator('#training-load').click();
  await page.clock.runFor(40);
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  expect(await attr(page, 'side-throw')).toBe(savedThrow.live);
  expect(await attr(page, 'side-throw-released')).toBe(savedThrow.released);
  expect(await attr(page, 'worker-x')).toBe(savedThrow.wx);
  expect(await attr(page, 'worker-y')).toBe(savedThrow.wy);
  const hpRestoredHold = await hpBar(page, 'worker');
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'false');
  await actionClears(page, 'player');
  await page.clock.runFor(600);
  expect(hpRestoredHold - await hpBar(page, 'worker'), 'restored hold releases into one -16 hit').toBe(16);
  await page.screenshot({ path: path.join(outDir, 'restored-throw-released-1366x768-ru.jpg'), type: 'jpeg', quality: 85 });
  writeFileSync(path.join(outDir, 'save-restore-summary.json'), JSON.stringify({ skyRestoredY: savedY, skyLock: savedLock, savedThrow }, null, 2));
  expect(errors).toEqual([]);
});
