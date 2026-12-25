import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { origin,
  actionBecomes, actionClears, arena, attr, diag, evidenceDir, installClockOnce,
  keyboardSpecialChord, pauseClockAt, positionHumanGap, seedSettings,
} from './bandit-finale-helpers.ts';

test.use({ video: 'off' });

test('Free Practice selector path runs human Bandit kit and active CPU dummy policy (#1131)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Free Practice route');
  test.setTimeout(240_000);
  const outDir = evidenceDir(info, 'free-practice');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedSettings(page, { difficulty: 'street', seed: 6633 });
  await installClockOnce(page);
  await page.goto(`${origin}/practice.html`);
  await expect(page.locator('#practice-lesson')).toBeAttached({ timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await pauseClockAt(page);
  await arena(page).focus();
  // 2. Free Practice selector path on practice.html: real pause/setup UI selects human Bandit, then active CPU dummy Bandit.
  await page.goto(`${origin}/practice.html`);
  await expect(page.locator('#practice-lesson')).toBeAttached({ timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await pauseClockAt(page);
  await arena(page).focus();
  const resumePractice = async (): Promise<void> => {
    for (let i = 0; i < 6 && (await attr(page, 'phase')) !== 'fighting'; i++) {
      const resumeBtn = page.locator('#resume');
      if (await resumeBtn.isVisible()) await resumeBtn.click({ timeout: 5_000 });
      else await page.keyboard.press('Escape');
      await page.clock.runFor(30);
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 5_000 });
  };
  const pausePractice = async (): Promise<void> => {
    for (let i = 0; i < 6 && (await attr(page, 'phase')) !== 'paused'; i++) {
      await page.keyboard.press('Escape');
      await page.clock.runFor(30);
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused', { timeout: 5_000 });
  };
  const applySetup = async (player: string, dummy: string, mode: string): Promise<void> => {
    await pausePractice();
    if ((await arena(page).getAttribute('data-practice-mode')) !== 'free') {
      await page.locator('#pause-card button[data-practice-mode="free"]').first().click({ timeout: 5_000 });
      await pausePractice();
      await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 5_000 });
    }
    await expect(page.locator('#practice-free-setup')).toBeVisible({ timeout: 5_000 });
    await page.locator(`#practice-free-setup button[data-player="${player}"]`).click({ timeout: 5_000 });
    await page.locator(`#practice-free-setup button[data-dummy="${dummy}"]`).click({ timeout: 5_000 });
    await page.locator(`#practice-free-setup button[data-mode="${mode}"]`).click({ timeout: 5_000 });
    await expect(arena(page)).toHaveAttribute('data-free-player', player, { timeout: 5_000 });
    await expect(arena(page)).toHaveAttribute('data-free-dummy', dummy, { timeout: 5_000 });
    await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', mode, { timeout: 5_000 });
    await resumePractice();
    await arena(page).focus();
  };

  await applySetup('bandit', 'boxer', 'idle');
  await positionHumanGap(page, 170, 'player', 14);
  await keyboardSpecialChord(page, 'banditBellyShove', 'p1');
  expect(await actionBecomes(page, 'player', 'banditBellyShove'), 'Free Practice human Bandit starts Belly Shove on real chord').toBe(true);
  await actionClears(page, 'player');
  await page.clock.runFor(500);
  await positionHumanGap(page, 170, 'player', 14);
  await page.keyboard.press('KeyJ');
  expect(await actionBecomes(page, 'player', 'banditNearStraight'), 'Free Practice neutral Light normal intact').toBe(true);
  await page.screenshot({ path: path.join(outDir, 'practice-human-bandit-kit-1366x768-ru.jpg'), type: 'jpeg', quality: 85 });

  await applySetup('boxer', 'bandit', 'cpu');
  const practiceCpuActions = new Set<string>();
  for (let i = 0; i < 180; i++) {
    const d = await diag(page);
    if (d.wAct) practiceCpuActions.add(d.wAct);
    if (d.pHp < 60) break;
    await page.clock.runFor(100);
  }
  expect(practiceCpuActions.size, `active Free Practice CPU dummy runs named Bandit policy (${[...practiceCpuActions].join(', ')})`).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: path.join(outDir, 'practice-cpu-bandit-policy-1366x768-ru.jpg'), type: 'jpeg', quality: 85 });
  writeFileSync(path.join(outDir, 'practice-cpu-actions.json'), JSON.stringify({ practiceCpuActions: [...practiceCpuActions] }, null, 2));
  expect(errors).toEqual([]);
});
