import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Free Practice pause setup (#1009): one visit stages the trainee, the partner
 * and the dummy behavior — a setup selection rebuilds the session back into the
 * same pause instead of starting the exchange, and the resume row rides the
 * scrolling card's bottom edge, so no route waits below the setup. The baseline
 * clipped it: a 744 px card viewport carried 1,411 px of content and Resume
 * sat at y≈1235, and every selection dismissed the overlay mid-setup.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const setup = (page: Page) => page.locator('#practice-free-setup');
const pauseCard = (page: Page) => page.locator('#pause-card');
const actionRow = (page: Page) => pauseCard(page).locator('.pause-actions');
const resume = (page: Page) => actionRow(page).locator('#resume');
const exitLink = (page: Page) => actionRow(page).locator('[data-practice-exit]');
const runUntil = async (page: Page, read: () => Promise<string>, want: string, budget = 600): Promise<void> => {
  for (let i = 0; i < budget && await read() !== want; i++) await page.clock.runFor(20);
};

/** The visible box of an overlay control; sticky rows report the pinned position. */
const box = (page: Page, locator: ReturnType<Page['locator']>): Promise<{ top: number; bottom: number }> =>
  locator.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  });

/** Loads the page and leaves a live free session on the paused setup. */
async function openPausedFreeSetup(page: Page, locale: 'ru' | 'en'): Promise<void> {
  await page.addInitScript(value => localStorage.setItem('mu-boxer.locale', value), locale);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-20T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.25`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-20T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runUntil(page, () => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(setup(page)).toBeVisible();
}

/** The resume row and the exit sit inside the visible viewport while the setup is open. */
async function expectRoutesReachable(page: Page, height: number, state: string): Promise<void> {
  const resumeBox = await box(page, resume(page));
  expect(resumeBox.bottom, `${state}: resume stays inside the viewport`).toBeLessThanOrEqual(height);
  expect(resumeBox.top, `${state}: resume is not clipped at the top`).toBeGreaterThanOrEqual(0);
  const exitBox = await box(page, exitLink(page));
  expect(exitBox.bottom, `${state}: the exit stays inside the viewport`).toBeLessThanOrEqual(height);
  expect(exitBox.top).toBeGreaterThanOrEqual(0);
}

test('one setup visit stages trainee, partner and behavior, then one resume returns to the fight', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pointer and keyboard route');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPausedFreeSetup(page, 'ru');
  await expectRoutesReachable(page, 768, 'setup open 1366x768');
  await page.screenshot({ path: info.outputPath('one-visit-pause-open-1366x768-ru.png') });

  // The trainee: the rebuild returns into the same pause (#1009), the pressed
  // control keeps focus, so repeated settings stay keyboard-usable.
  await setup(page).locator('[data-player=slider]').click();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'slider');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(setup(page)).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.getAttribute('data-player'))).toBe('slider');

  // The partner and the dummy behavior in the same visit, without a second pause.
  await setup(page).locator('[data-dummy=officer]').click();
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'officer');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(setup(page)).toBeVisible();
  await setup(page).locator('[data-mode=guard]').click();
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'guard');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expectRoutesReachable(page, 768, 'after the selections 1366x768');
  await page.screenshot({ path: info.outputPath('one-visit-staged-1366x768-ru.png') });

  // One clear return: the resume row starts the exchange with the staged lineup.
  await resume(page).click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });
  await expect(arena(page)).toHaveAttribute('data-free-player', 'slider');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'officer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'guard');
  // The seats name the fighters actually sitting in them (#302).
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('НЕФОРМАЛ');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toHaveText('УЧАСТКОВЫЙ');
  await page.screenshot({ path: info.outputPath('one-visit-running-1366x768-ru.png') });
  expect(errors).toEqual([]);
  await page.close();
});

test('menu Practice loads only the current pair and can retry a failed switch in the same pause', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Practice route');
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const art = '**/art/fight/angelika-0.webp';
  let requests = 0;
  await page.route(art, route => {
    requests++;
    return route.abort();
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${origin}/`);
  await page.locator('#practice').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });
  expect(requests, 'unrelated artwork is independent of the first exercise').toBe(0);
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await page.keyboard.press('Escape');
  await setup(page).locator('[data-player=angelika]').click();
  await expect(page.locator('#practice-art-status')).toContainText('повторить');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('.player-hud strong')).toHaveText('БОКСЁР');
  await expect(exitLink(page)).toBeVisible();
  expect(requests).toBe(1);
  await page.unroute(art);
  await resume(page).click();
  await expect(page.locator('#practice-art-status')).toBeHidden();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });
  await expect(page.locator('.player-hud strong')).toHaveText('АНЖЕЛИКА');
  expect(errors).toEqual([]);
});

test('resume and the exit answer keyboard and stay inside short viewports', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1024, height: 600 });
  await openPausedFreeSetup(page, 'ru');
  await expectRoutesReachable(page, 600, 'setup open 1024x600');

  // The pause entry focus sits on resume; Enter is the keyboard resume route.
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('resume');
  await page.keyboard.press('Enter');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });

  // Re-open and change a setting: the kept focus answers the keyboard again.
  await page.keyboard.press('Escape');
  await setup(page).locator('[data-player=worker]').click();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'worker');
  expect(await page.evaluate(() => document.activeElement?.getAttribute('data-player'))).toBe('worker');
  await page.keyboard.press('Enter');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(setup(page)).toBeVisible();

  // The keyboard walk reaches the resume row and the exit without searching
  // below the setup; both stay pinned inside the viewport while focused.
  await page.keyboard.press('Escape');
  let walked = '';
  for (let stop = 0; stop < 60 && walked !== 'resume'; stop++) {
    await page.keyboard.press('Tab');
    walked = await page.evaluate(() => document.activeElement?.id ?? '');
  }
  expect(walked, 'the walk reaches resume').toBe('resume');
  const focusedResume = await box(page, resume(page));
  expect(focusedResume.bottom).toBeLessThanOrEqual(600);
  for (let stop = 0; stop < 20; stop++) {
    await page.keyboard.press('Tab');
    const current = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-practice-exit') !== null ? 'exit' : document.activeElement?.id ?? '');
    if (current === 'exit') break;
  }
  expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-practice-exit'))).toBe(true);
  await page.screenshot({ path: info.outputPath('keyboard-exit-focused-1024x600-ru.png') });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/index\.html\?focus=practice/, { timeout: 15_000 });
  expect(errors).toEqual([]);
  await page.close();
});

test('the kept-open setup holds short screens, the guide list and the exit route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(150_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  for (const size of [
    { width: 320, height: 568 }, { width: 844, height: 390 },
    { width: 422, height: 195 }, { width: 284, height: 160 },
  ]) {
    const state = `setup open ${size.width}x${size.height}`;
    await page.setViewportSize(size);
    await openPausedFreeSetup(page, 'ru');

    expect(await pauseCard(page).locator('.pause-scroll').evaluate(el => el.clientHeight), state).toBeGreaterThanOrEqual(44);
    // The tallest free-setup state: the move reference list open.
    await setup(page).locator('#practice-free-guide').click();
    await expect(page.locator('#practice-free-guide-list')).toBeVisible();
    await expectRoutesReachable(page, size.height, state);
    await page.screenshot({ path: info.outputPath(`kept-open-${size.width}x${size.height}-ru.png`) });

    // The exit answers from the row the setup never hides.
    await exitLink(page).click();
    await expect(page).toHaveURL(/index\.html\?focus=practice/, { timeout: 15_000 });
    await page.goto(`${origin}/practice.html?renderScale=0.25`);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
  }
  expect(errors).toEqual([]);
  await page.close();
});

test('a recorded take survives a lineup change and the recorder keeps its contract', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPausedFreeSetup(page, 'ru');

  // Recording keeps its continue-the-fight contract: the take starts and the
  // fight runs so the dummy seat records real steps (#292, unchanged).
  await setup(page).locator('[data-rec=record]').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'recording');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.down('d');
  await page.clock.runFor(700);
  await page.keyboard.up('d');
  expect(Number(await attr(page, 'free-recorder-steps'))).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await setup(page).locator('[data-rec=finish]').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'worker');

  // The kept-open setup: a partner change rebuilds into the same pause, the
  // slot survives the rebuild and its mismatch is explained in place (#292).
  // Finishing a take deliberately resumed the fight (the recorder's contract),
  // so the setup opens again by pause — the selections themselves never dismiss it.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await setup(page).locator('[data-dummy=officer]').click();
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'officer');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'worker');
  await expect(page.locator('#practice-free-record-note')).toBeVisible();
  await page.screenshot({ path: info.outputPath('slot-mismatch-kept-open-1366x768-ru.png') });
  await resume(page).click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'worker');
  expect(errors).toEqual([]);
  await page.close();
});

test('lesson entry keeps its start-through-the-pause route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop route');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPausedFreeSetup(page, 'ru');

  // The exercise picker is not part of the kept-open setup contract: picking a
  // lesson from the pause starts it at once, exactly as before (#513).
  await page.locator('#practice-pause-picker button[data-practice-lesson=combo]').click();
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'lesson', { timeout: 15_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });
  await expect(arena(page)).toHaveAttribute('data-lesson-scenario', 'combo');
  expect(errors).toEqual([]);
  await page.close();
});
