import { expect, test, type Page } from '@playwright/test';
import { installPad, press } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Browser acceptance of #723: a guide command follows the binding the active
 * controls really use. A remapped keyboard light and a remapped pad light
 * re-render the Free Practice rows with the new cap, and the changed command
 * then performs the advertised move. A lineup change and a real side change
 * re-render the rows without stale labels, and each Versus seat quotes only
 * its own fighter's commands with its own seat's keys.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const guideList = (page: Page) => page.locator('#practice-free-guide-list');
const row = (page: Page, name: RegExp) => guideList(page).locator('.practice-free-guide-item').filter({ hasText: name });
const shotRow = (page: Page) => row(page, /ВЫСТРЕЛ/).filter({ hasNotText: 'ВНИЗ' });

/** Enters a running free session with the Officer driven and the pause open. */
async function openFreeOfficer(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.25`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-free-setup')).toBeVisible();
  await page.locator('#practice-free-setup [data-player=officer]').click();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'officer', { timeout: 20_000 });
  // The kept-open setup (#1009): the helper leaves a running session, so one
  // explicit resume follows the selection that now stays in the pause.
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** Pauses, then makes sure the move list is open: a rebuild keeps it open. */
async function openGuide(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  if (!(await guideList(page).isVisible())) await page.locator('#practice-free-guide').click();
  await expect(guideList(page)).toBeVisible();
}

/** Closes the list and resumes the fight. */
async function closeGuideAndResume(page: Page): Promise<void> {
  if (await guideList(page).isVisible()) await page.locator('#practice-free-guide').click();
  await expect(guideList(page)).toBeHidden();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

test('the remapped keyboard light re-renders the guide and performs the command', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard viewport');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  // The saved snapshot hands Light to KeyI; the rest of the profile keeps its defaults.
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
    controls: { keyboard: { p1: { light: ['KeyI'] } } },
  }));
  await openFreeOfficer(page);
  await openGuide(page);

  // The row quotes the remapped cap, not the default J.
  await expect(row(page, /ЛЕВЫЙ ЛЁГКИЙ/)).toHaveText('ЛЕВЫЙ ЛЁГКИЙI');
  await page.screenshot({ path: info.outputPath('guide-keys-remap-ru-1366x768.png') });
  await closeGuideAndResume(page);

  // The changed command really performs the move it names.
  await page.keyboard.press('KeyI');
  await page.clock.runFor(80);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  expect(errors).toEqual([]);
});

test('the remapped pad light re-renders the guide and performs the command', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'controlled pad route');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installPad(page);
  // The saved snapshot hands Light to the Standard X/□ button (index 2).
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
    controls: { gamepad: { p1: { light: [2] } } },
  }));
  await openFreeOfficer(page);
  // The first deliberate pad press selects the controller: the guide then
  // resolves the pad labels for the next open.
  await press(page, 2);
  await openGuide(page);

  // The row quotes the remapped pad button, not the default A/×.
  await expect(row(page, /ЛЕВЫЙ ЛЁГКИЙ/)).toHaveText('ЛЕВЫЙ ЛЁГКИЙX/□');
  await page.screenshot({ path: info.outputPath('guide-pad-remap-ru-1366x768.png') });
  await closeGuideAndResume(page);

  // The changed command really performs the move it names.
  await press(page, 2);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  expect(errors).toEqual([]);
});

test('a lineup change and a side change re-render the rows without stale labels', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard viewport');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openFreeOfficer(page);
  await openGuide(page);
  await expect(row(page, /ЛЕВЫЙ ЛЁГКИЙ/)).toHaveCount(1);
  await expect(shotRow(page)).toHaveText(/← › → \+ J$/);

  // Another lineup with the list open: the reopened rows answer the new fighter.
  await page.locator('#practice-free-setup [data-player=worker]').click();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'worker', { timeout: 20_000 });
  // The kept-open setup (#1009): the selection stays in the pause; the resume
  // then runs the rebuilt session for the stationary-frame check below.
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  // While the rebuilt session runs with the list still attached, a stationary
  // frame rebuilds no rows: the rendered text is the token.
  await page.evaluate(() => document.querySelector('.practice-free-guide-item')?.setAttribute('data-stay', '1'));
  await page.clock.runFor(300);
  expect(await page.evaluate(() => document.querySelector('.practice-free-guide-item')?.getAttribute('data-stay') ?? null),
    'a stationary frame keeps the rendered rows').toBe('1');
  await openGuide(page);
  await expect(row(page, /ЛЕВЫЙ ЛЁГКИЙ/)).toHaveCount(0);
  await expect(guideList(page)).toContainText('ТЫЧОК');
  await page.screenshot({ path: info.outputPath('guide-lineup-worker-ru-1366x768.png') });

  // Back to the Officer: the shot row returns with the left-side arrows.
  await page.locator('#practice-free-setup [data-player=officer]').click();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'officer', { timeout: 20_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await openGuide(page);
  await expect(shotRow(page)).toHaveText(/← › → \+ J$/);

  // A real side change mirrors the chord: the reopened row lost the stale arrows.
  await closeGuideAndResume(page);
  await page.locator('#practice-free-swap').click();
  // The request applies at the next idle boundary: frozen-clock frames to the re-stage.
  await page.clock.runFor(2500);
  await expect(arena(page)).toHaveAttribute('data-free-side', 'right', { timeout: 10_000 });
  await openGuide(page);
  await expect(shotRow(page)).toHaveText(/→ › ← \+ J$/);
  await page.screenshot({ path: info.outputPath('guide-side-right-ru-1366x768.png') });
  expect(errors).toEqual([]);
});

/** Launches the two-human versus (boxer P1, worker P2), claims both seats and waits for the fight. */
async function openVersus(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await page.keyboard.press('KeyA');
  await page.keyboard.press('ArrowLeft');
  await page.locator('#arena').focus();
}

test('each Versus seat quotes only its fighter with its own seat keys', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard viewport');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersus(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();

  // P1 Boxer: the jab row and no Worker-only attack rows.
  await page.locator('#versus-guide-p1').click();
  const list = page.locator('#versus-guide-list');
  await expect(list).toContainText('ДЖЕБ');
  await expect(list).not.toContainText('ТЫЧОК');
  await expect(list).not.toContainText('ОТБОЙ ДРЕВКОМ');
  await page.screenshot({ path: info.outputPath('guide-versus-p1-boxer-ru-1366x768.png') });

  // P2 Worker: the same screen re-renders the other lineup with the P2 keys.
  await page.locator('#versus-guide-p2').click();
  await expect(list).toContainText('ТЫЧОК');
  await expect(list).toContainText('ОТБОЙ ДРЕВКОМ');
  await expect(list).not.toContainText('ДЖЕБ');
  await expect(list).toContainText('Num 7');
  await page.screenshot({ path: info.outputPath('guide-versus-p2-worker-ru-1366x768.png') });

  // A stationary pause frame rebuilds neither the guide rows nor the HUD pips:
  // the markers survive the frames the guard skipped.
  await page.evaluate(() => {
    document.querySelector('#versus-guide-list li')?.setAttribute('data-stay', '1');
    document.querySelector('#versus-pips-p1 i')?.setAttribute('data-stay', '1');
  });
  await page.clock.runFor(300);
  const stayed = await page.evaluate(() =>
    document.querySelector('#versus-guide-list li')?.getAttribute('data-stay') === '1' &&
    document.querySelector('#versus-pips-p1 i')?.getAttribute('data-stay') === '1');
  expect(stayed, 'a stationary frame keeps the rendered rows and pips').toBe(true);
  expect(errors).toEqual([]);
});
