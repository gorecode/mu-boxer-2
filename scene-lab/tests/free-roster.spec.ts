import { expect, test, type Page } from '@playwright/test';

test.use({ video: 'off' });
test.setTimeout(150_000);

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string) => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const runUntil = async (page: Page, read: () => Promise<string>, want: string, budget = 600): Promise<void> => {
  for (let i = 0; i < budget && await read() !== want; i++) await page.clock.runFor(20);
};
const hpValue = (t: string | null): number => Number((t ?? '').split('/')[0]?.trim() || '0');

/** Loads the page and leaves the fake clock paused on a live free session. */
async function openFree(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-10T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-10T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runUntil(page, () => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

const setup = (page: Page) => page.locator('#practice-free-setup');
/** Applies one setup selection; the rebuild returns into the same pause (#1009), then the exercise resumes. */
const pick = async (page: Page, group: 'player' | 'dummy' | 'mode', value: string): Promise<void> => {
  if ((await attr(page, 'phase')) !== 'paused') {
    await page.keyboard.press('Escape');
    await expect(setup(page)).toBeVisible();
  }
  await setup(page).locator(`[data-${group}=${value}]`).click();
  await runUntil(page, () => attr(page, group === 'mode' ? 'free-dummy-mode' : `free-${group}`), value);
  await page.clock.runFor(50);
  // The kept-open setup: the selection never dismisses the pause by itself.
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(setup(page)).toBeVisible();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(50);
};
const leftName = (page: Page) => page.locator('.fighter-hud.player-hud strong');
const rightName = (page: Page) => page.locator('.fighter-hud.worker-hud strong');

test('the Officer trains in the trainee seat: real canvas identity, real hits, quiet dummy and safe swap', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openFree(page);

  // The Officer takes the trainee seat: the HUD, the bar labels and the canvas
  // name the fighter actually sitting there (#513).
  await pick(page, 'player', 'officer');
  await expect(arena(page)).toHaveAttribute('data-free-player', 'officer');
  await expect(leftName(page)).toHaveText('УЧАСТКОВЫЙ');
  await expect(rightName(page)).toHaveText('РАБОЧИЙ');
  await expect(page.locator('#player-health')).toHaveAttribute('aria-label', 'Здоровье Участкового');
  await expect(page.locator('#player-guard')).toHaveAttribute('aria-label', 'Защита Участкового');
  await expect(page.locator('#practice-hint')).toContainText('УЧАСТКОВЫЙ');
  await page.screenshot({ path: info.outputPath('free-roster-officer-trainee-1366x768-ru.png') });

  // He walks away from the marks by his own contract while the idle worker dummy stays put.
  await page.keyboard.down('a');
  await page.clock.runFor(500);
  await page.keyboard.up('a');
  await page.keyboard.press('Escape');
  const walkedX = Number(await attr(page, 'worker-x'));
  const walked = Number(await attr(page, 'player-x'));
  await page.screenshot({ path: info.outputPath('free-roster-officer-walk-1366x768-ru.png') });
  expect(walked, 'the officer really walked out of the mark').toBeLessThan(595);
  expect(walkedX, 'the idle dummy never walks').toBe(830);
  await page.locator('#resume').click();

  // The officer trainee receives a real attack from the CPU worker dummy.
  await pick(page, 'dummy', 'worker');
  await pick(page, 'mode', 'cpu');
  const hp0 = hpValue(await page.locator('#player-hp').textContent());
  await runUntil(page, async () => hpValue(await page.locator('#player-hp').textContent()) < hp0 ? 'hit' : 'whole', 'hit', 900);
  expect(hpValue(await page.locator('#player-hp').textContent()), 'the CPU dummy lands a real hit on the Officer').toBeLessThan(hp0);
  await page.screenshot({ path: info.outputPath('free-roster-officer-hit-1366x768-ru.png') });

  // The trainee's guide names his one granted attack (#573): the shot row with
  // its chord replaces the old empty note — the Officer owns a real attack.
  await pick(page, 'player', 'boxer');
  await pick(page, 'player', 'officer');
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').click();
  await expect(page.locator('#practice-free-guide-list')).toBeVisible();
  await expect(page.locator('#practice-free-guide-list')).toContainText('ВЫСТРЕЛ');
  await expect(page.locator('#practice-free-guide-list')).toContainText('← › → + J');
  await page.locator('#practice-free-guide').click();
  await page.locator('#resume').click();

  // The marks return on demand and the sides swap safely: the seats keep their fighters.
  await page.locator('#practice-free-reset').click();
  await runUntil(page, () => attr(page, 'free-side'), 'left');
  await expect(arena(page)).toHaveAttribute('data-free-player', 'officer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'worker');
  await page.locator('#practice-free-swap').click();
  await runUntil(page, () => attr(page, 'free-side'), 'right');
  await expect(leftName(page)).toHaveText('УЧАСТКОВЫЙ');
  await expect(rightName(page)).toHaveText('РАБОЧИЙ');
  expect(errors).toEqual([]);
  await page.close();
});

test('the Officer dummy stays quiet in idle, holds his own guard and walks under CPU', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openFree(page);

  // Idle officer dummy: the jab lands for real and no one answers.
  await pick(page, 'dummy', 'officer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'officer');
  await expect(rightName(page)).toHaveText('УЧАСТКОВЫЙ');
  const hp0 = hpValue(await page.locator('#worker-hp').textContent());
  await page.keyboard.press('j');
  await runUntil(page, async () => hpValue(await page.locator('#worker-hp').textContent()) < hp0 ? 'hit' : 'whole', 'hit', 600);
  await page.clock.runFor(1500);
  await expect(arena(page)).toHaveAttribute('data-worker-action', '');
  await page.screenshot({ path: info.outputPath('free-roster-officer-idle-dummy-1366x768-ru.png') });

  // The guard recipe rides the block the Officer now declares (#599): the
  // buttons accept the choice and the dummy holds his own guard, and the
  // choice survives a dummy swap because the Worker declares the block too.
  await page.keyboard.press('Escape');
  await expect(setup(page)).toBeVisible();
  await expect(setup(page).locator('[data-mode=guard]')).toBeEnabled();
  await expect(setup(page).locator('[data-mode=after-hit]')).toBeEnabled();
  await expect(page.locator('#practice-free-mode-note')).toBeHidden();
  await page.screenshot({ path: info.outputPath('free-roster-officer-guard-supported-1366x768-ru.png') });
  await setup(page).locator('[data-mode=guard]').click();
  await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'guard');
  // The kept-open setup (#1009): the guard choice stays pressed after the
  // rebuild and the dummy swap happens in the same visit, without reopening.
  await expect(setup(page)).toBeVisible();
  await expect(setup(page).locator('[data-mode=guard]')).toHaveAttribute('aria-pressed', 'true');
  await setup(page).locator('[data-dummy=worker]').click();
  await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'worker');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'guard');
  await expect(setup(page).locator('[data-mode=guard]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#resume').click();

  // CPU: the Officer walks under his own campaign policy, the neutral Boxer stays.
  await pick(page, 'mode', 'cpu');
  const startX = await attr(page, 'worker-x');
  await runUntil(page, async () => {
    const now = Number(await attr(page, 'worker-x'));
    return Math.abs(now - Number(startX)) > 30 ? 'moved' : 'still';
  }, 'moved', 900);
  await page.screenshot({ path: info.outputPath('free-roster-officer-cpu-1366x768-ru.png') });
  await pick(page, 'dummy', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  // The pause card owns the note: assert it from the pause.
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-free-ai-note')).toBeVisible();
  await expect(page.locator('#practice-free-ai-note')).toContainText('нейтральный');
  await page.locator('#resume').click();
  const boxerX = await attr(page, 'worker-x');
  await page.clock.runFor(1200);
  await expect(arena(page)).toHaveAttribute('data-worker-x', boxerX);
  expect(errors).toEqual([]);
  await page.close();
});

test('exercises follow the staged pair: refused for the Officer, explained, with the free route kept', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openFree(page);

  // With the Officer trainee the granted shot stages the punish exercise and the
  // approved guards stage lowHigh (#599), so the picker offers free, punish and
  // lowHigh; the note names the pair and what still misses.
  await pick(page, 'player', 'officer');
  await expect(page.locator('#practice-lesson')).toHaveValue('free');
  expect(await page.locator('#practice-lesson option').count(), 'free stays reachable in the select').toBe(3);
  await page.keyboard.press('Escape');
  for (const id of ['combo', 'mixed', 'ram', 'heelSwap']) {
    await expect(page.locator(`#practice-pause-picker button[data-practice-lesson=${id}]`)).toBeHidden();
  }
  await expect(page.locator('#practice-pause-picker button[data-practice-mode=free]')).toBeVisible();
  await expect(page.locator('#practice-pause-picker button[data-practice-lesson=punish]')).toBeVisible();
  await expect(page.locator('#practice-pause-picker button[data-practice-lesson=lowHigh]')).toBeVisible();
  await expect(page.locator('#practice-lessons-note')).toBeVisible();
  await expect(page.locator('#practice-lessons-note')).toContainText('УЧАСТКОВЫЙ');
  await expect(page.locator('#practice-lessons-note')).toContainText('ДЖЕБ');
  await page.screenshot({ path: info.outputPath('free-roster-lessons-refused-1366x768-ru.png') });
  await page.locator('#resume').click();

  // The guard exercise with the Worker trainee stages; the Boxer-only ones do not.
  await pick(page, 'player', 'worker');
  await expect(page.locator('#practice-lesson')).toHaveValue('free');
  const options = await page.locator('#practice-lesson option').evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value));
  expect(options).toContain('lowHigh');
  expect(options).toContain('punish');
  expect(options).not.toContain('combo');
  expect(options).not.toContain('heelSwap');
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-pause-picker button[data-practice-lesson=lowHigh]')).toBeVisible();
  await expect(page.locator('#practice-pause-picker button[data-practice-lesson=combo]')).toBeHidden();
  await expect(page.locator('#practice-lessons-note')).toBeVisible();

  // The eligible exercise starts through the pause and stages the chosen pair.
  await page.locator('#practice-pause-picker button[data-practice-lesson=lowHigh]').click();
  await runUntil(page, () => attr(page, 'practice-mode'), 'lesson');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'lesson');
  await expect(arena(page)).toHaveAttribute('data-lesson-scenario', 'lowHigh');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(leftName(page)).toHaveText('РАБОЧИЙ');
  await expect(rightName(page)).toHaveText('РАБОЧИЙ');
  await page.screenshot({ path: info.outputPath('free-roster-worker-lowhigh-1366x768-ru.png') });

  // Back to free, restore the Boxer pair: every exercise comes back and the
  // example still passes with its authored staging.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runUntil(page, () => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await pick(page, 'player', 'boxer');
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-pause-picker button[data-practice-lesson=combo]')).toBeVisible();
  await expect(page.locator('#practice-lessons-note')).toBeHidden();
  await page.locator('#practice-pause-picker button[data-practice-lesson=lowHigh]').click();
  await runUntil(page, () => attr(page, 'lesson-scenario'), 'lowHigh');
  await page.locator('#practice-demo-toggle').click();
  await expect(page.locator('#practice-demo')).toBeVisible();
  await page.locator('#practice-demo-play').click();
  // The example advances on the frame clock: the fake clock drives it here.
  await runUntil(page, async () => (await page.locator('#practice-demo').getAttribute('data-demo-state')) === 'success' ? 'success' : 'running', 'success', 900);
  await expect(page.locator('#practice-demo')).toHaveAttribute('data-demo-state', 'success');
  await page.locator('#practice-demo-close').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
  await page.close();
});

test('the Officer dummy records a real walk take and replays it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openFree(page);
  await pick(page, 'dummy', 'officer');

  // Recording hands the seat to the Officer: a held direction walks him.
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-rec=record]').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'recording');
  await page.keyboard.down('d'); // screen-right: the dummy's own back, so he walks away
  await page.clock.runFor(700);
  await page.keyboard.up('d');
  const walkedX = Number(await attr(page, 'worker-x'));
  expect(walkedX, 'the officer dummy really walks during the take').toBeGreaterThan(830);
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-rec=finish]').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'officer');
  expect(Number(await attr(page, 'free-recorder-steps'))).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('free-roster-officer-take-1366x768-ru.png') });

  // The vitals restage, then the replay walks the same direction for real.
  await page.clock.runFor(1200);
  await page.locator('#practice-free-reset').click();
  await runUntil(page, () => attr(page, 'free-side'), 'left');
  const before = Number(await attr(page, 'worker-x'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-rec=play]').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'playing');
  await runUntil(page, async () => {
    const now = Number(await attr(page, 'worker-x'));
    return now > before + 20 ? 'moved' : 'still';
  }, 'moved', 600);
  await runUntil(page, () => attr(page, 'free-recorder'), 'idle');
  expect(errors).toEqual([]);
  await page.close();
});
