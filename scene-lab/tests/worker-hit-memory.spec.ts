import { expect, test, type Page } from '@playwright/test';
import { verificationFramePath } from './verification-frames.ts';

/**
 * Production acceptance of the hit-history memory (#407): the real pages, real
 * keyboard input and the AI brain on street difficulty. The light jab/cross
 * pressure runs on «отдельный бой» (fight.html), the sweep stalling pattern on
 * «Против CPU» (game.html). Both run on the full raster so the saved frames show
 * the actual sprites, the held stance and the counter answer. Frames land in the
 * run's own outputDir; to regenerate the committed verification frames, point
 * WORKER_HIT_MEMORY_VERIFICATION_DIR at
 * assets/prototypes/gameplay/worker-hit-memory/verification/ (#415).
 */
const num = async (page: Page, key: string): Promise<number> => Number(await page.locator('#arena').getAttribute(`data-${key}`) ?? NaN);
const hp = async (page: Page, who: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${who}-hp`).textContent())?.split('/')[0]?.trim());
const guardWidth = async (page: Page, who: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${who}-guard`).evaluate(node => node.style.width)).replace('%', ''));

async function press(page: Page, code: string, after: number): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(60);
  await page.keyboard.up(code);
  await page.clock.runFor(after);
}

function assertAdaptation(hits: number, blocks: number, counters: number): void {
  // The pattern lands first: at least two applications of the same technique hit the worker.
  expect(hits, 'the repeated technique never landed twice').toBeGreaterThanOrEqual(2);
  // Then adaptation answers it: a held stance defends a later application.
  expect(blocks, 'no application was defended by the prepared stance').toBeGreaterThanOrEqual(1);
  // And the defense hands over to the existing answers: a real counter contact lands on the boxer.
  expect(counters, 'no counter contact followed the defense').toBeGreaterThanOrEqual(1);
}

test('light jab/cross pressure on «отдельный бой»: the worker reads the base command, blocks and counters', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-12-07T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-07T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').focus();
  let hits = 0, blocks = 0, counters = 0;
  let blockFrame = false, counterFrame = false;
  for (let i = 0; i < 18; i++) {
    const workerBefore = await hp(page, 'worker'), guardBefore = await guardWidth(page, 'worker');
    const playerBefore = await hp(page, 'player');
    // The light hand alternates jab and cross: repeated presses are one base command.
    await press(page, 'KeyJ', 520);
    const workerAfter = await hp(page, 'worker'), guardAfter = await guardWidth(page, 'worker');
    const playerAfter = await hp(page, 'player');
    if (workerAfter < workerBefore) hits++;
    // The guard bar only drains on a defended contact; it regenerates otherwise.
    if (workerAfter === workerBefore && guardAfter < guardBefore) {
      blocks++;
      if (!blockFrame) {
        blockFrame = true;
        await page.locator('.arena-shell').screenshot({ path: verificationFramePath(info, '02-light-pressure-blocked.png') });
      }
    }
    if (playerAfter < playerBefore) counters++;
    if (counters > 0 && !counterFrame) {
      counterFrame = true;
      await page.locator('.arena-shell').screenshot({ path: verificationFramePath(info, '03-worker-counter-lands.png') });
    }
    // A short real step in keeps the next press inside the light reach after pushback.
    await page.keyboard.down('KeyD');
    await page.clock.runFor(160);
    await page.keyboard.up('KeyD');
    await page.clock.runFor(90);
    if (hits >= 2 && blocks > 0 && counters > 0) break;
  }
  expect(errors, errors.join('; ')).toEqual([]);
  assertAdaptation(hits, blocks, counters);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('01-light-pressure-end.png') });
});

test('sweep pressure on «Против CPU»: the risen worker holds the low stance, blocks and counters', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  })));
  await page.clock.install({ time: new Date('2026-12-07T09:00:00Z') });
  await page.goto('./game.html?lang=ru');
  await page.clock.pauseAt(new Date('2026-12-07T10:00:00Z'));
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').focus();
  let hits = 0, blocks = 0, counters = 0;
  let blockFrame = false, counterFrame = false;
  for (let i = 0; i < 16; i++) {
    // Real movement keeps the sweep reach after every knockback, like the repro's closing steps.
    for (let burst = 0; burst < 4 && (await num(page, 'worker-x')) - (await num(page, 'player-x')) > 330; burst++) {
      await page.keyboard.down('KeyD');
      await page.clock.runFor(150);
      await page.keyboard.up('KeyD');
      await page.clock.runFor(60);
    }
    const workerBefore = await hp(page, 'worker'), guardBefore = await guardWidth(page, 'worker');
    const playerBefore = await hp(page, 'player');
    // Down + back + the kick button: the command path resolves the real crouchSweep.
    await page.keyboard.down('KeyS');
    await page.keyboard.down('KeyA');
    await page.keyboard.down('KeyN');
    await page.clock.runFor(60);
    await page.keyboard.up('KeyN');
    // The guard drain is visible while the sweep travels and right after the contact;
    // the guard regenerates quickly, so track the minimum across the whole cycle.
    let guardSeen = false, guardLow = guardBefore;
    for (let sample = 0; sample < 6; sample++) {
      await page.clock.runFor(105);
      guardLow = Math.min(guardLow, await guardWidth(page, 'worker'));
      // The defended contact is on screen right now: capture the held stance, not the aftermath.
      if (!blockFrame && guardLow < guardBefore - 5 && (await hp(page, 'worker')) === workerBefore) {
        blockFrame = true;
        await page.locator('.arena-shell').screenshot({ path: verificationFramePath(info, '05-sweep-blocked-stance.png') });
      }
    }
    guardSeen = guardLow < guardBefore - 5;
    await page.keyboard.up('KeyS');
    await page.keyboard.up('KeyA');
    const workerAfter = await hp(page, 'worker');
    const playerAfter = await hp(page, 'player');
    if (workerAfter < workerBefore) hits++;
    // The guard bar only drains on a defended contact; it regenerates between presses.
    if (workerAfter === workerBefore && guardSeen) {
      blocks++;
      if (!blockFrame) {
        blockFrame = true;
        await page.locator('.arena-shell').screenshot({ path: verificationFramePath(info, '05-sweep-blocked-stance.png') });
      }
    }
    if (playerAfter < playerBefore) counters++;
    if (counters > 0 && !counterFrame) {
      counterFrame = true;
      await page.locator('.arena-shell').screenshot({ path: verificationFramePath(info, '06-worker-counter-lands.png') });
    }
    if (hits >= 2 && blocks > 0 && counters > 0) break;
  }
  expect(errors, errors.join('; ')).toEqual([]);
  assertAdaptation(hits, blocks, counters);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('04-sweep-pressure-end.png') });
});
