import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { chooseCpuOpponent, confirmArenaStep } from './versus-arena-step.ts';

/**
 * The «Против CPU» acceptance (#324, #512): one keyboard drives the entry and
 * both answers — own fighter, then the CPU opponent — and the same fight screen
 * runs the two-win match with pause, rematch and the reselect that allows
 * another mode. The fake clock advances the simulation; every click and key is
 * a real event.
 */
const origin = harness.previewBase;

async function openCpuMatch(page: Page, opponent = 'worker', firstAction = false): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  })));
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  // (#347) The second keyboard group answers no mode but takes seat p2 early.
  // The paused fake clock needs a tick for the select loop to see the join.
  await page.keyboard.press('ArrowLeft');
  await page.clock.runFor(100);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'false');
  await page.locator('#versus-seat-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await chooseCpuOpponent(page, opponent);
  await confirmArenaStep(page);
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
  if (firstAction) {
    for (let i = 0; i < 80 && (await arena.getAttribute('data-phase')) === 'countdown'; i++) await page.clock.runFor(50);
  } else {
    await page.clock.runFor(3600);
  }
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** Runs the fake clock until the live round stops fighting (the ending may still play). */
async function spendFighting(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  for (let i = 0; i < 900 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(250);
}

/** Runs until the match reducer reports the finished match's result board. */
async function toResult(page: Page): Promise<void> {
  const host = page.locator('.versus-fight');
  for (let i = 0; i < 500 && (await host.getAttribute('data-versus-phase')) !== 'result'; i++) await page.clock.runFor(250);
  await expect(host).toHaveAttribute('data-versus-phase', 'result');
  await expect(page.locator('#versus-result')).toBeVisible();
}

test('the public Versus CPU fight uses the round seed for its opening', async ({ context }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop Versus route');
  test.setTimeout(120_000);
  for (const [seed, opening] of [[0, 'animatorBrickPocket'], [42, 'animatorClawPounce']] as const) {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.addInitScript(seedValue => { Math.random = () => seedValue / 0x100000000; }, seed);
    await openCpuMatch(page, 'animator', true);
    await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-animator');
    const arena = page.locator('#arena');
    let action = await arena.getAttribute('data-worker-action');
    for (let frame = 0; frame < 60 && !action; frame++) {
      await page.clock.runFor(100);
      action = await arena.getAttribute('data-worker-action');
    }
    expect(action).toBe(opening);
    await page.close();
  }
});

test('one keyboard plays «Против CPU» to the result, rematch and a two-players reselect', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'the CPU route is driven on the desktop viewport');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 670 });
  await openCpuMatch(page);

  // The launch is boxer against the CPU Worker; only the human seat owns a device.
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  // The canvas announces the CPU match's lineup (#417), the mixed pair names the characters.
  expect(await page.evaluate(() => document.getElementById('arena')?.getAttribute('aria-label'))).toBe('Бой: Боксёр против Рабочего.');
  expect(await page.evaluate(() => document.getElementById('arena')?.getAttribute('data-i18n-aria'))).toBe('hud:aria.arenaMatchup');
  const fight = page.locator('.versus-fight');
  await expect(fight).toHaveAttribute('data-p1-device', 'keys-p1');
  await expect(fight).toHaveAttribute('data-p2-device', '');
  await expect(page.locator('#versus-devices')).toHaveText('Клавиатура 1 · CPU');

  // The CPU opens real actions on its own; nobody feeds seat p2.
  const workerX = () => page.locator('#arena').getAttribute('data-worker-x');
  let cpuActed = false;
  for (let i = 0; i < 300 && !cpuActed; i++) {
    const before = await workerX();
    await page.clock.runFor(250);
    cpuActed = (await workerX()) !== before;
  }
  expect(cpuActed, 'the CPU Worker moves without any p2 input').toBe(true);

  // The pause path works for the one human: open, hold, release. The resume
  // works while the foreign key stays held (#347): the CPU seat gates nothing.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#versus-pause-devices span[data-seat="p2"]')).toContainText('CPU');
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.press('Escape');
  await waitFighting(page);
  await page.keyboard.up('ArrowLeft');

  // Round 1 falls, the match relaunches round 2 with the same CPU contract.
  await spendFighting(page);
  await waitNextLaunch(page, '2');
  await expect(page.locator('.round-clock small')).toHaveText('Раунд 2');
  await waitFighting(page);
  await toResult(page);
  await expect(page.locator('#versus-result-score')).toHaveText('0 : 2');
  await expect(page.locator('#versus-result-title')).toContainText('P2');

  // The rematch starts over and keeps the CPU seat device-free.
  await page.locator('#versus-rematch').click();
  await expect(page.locator('#versus-score')).toHaveText('0–0');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await page.clock.runFor(3600);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await expect(fight).toHaveAttribute('data-p2-device', '');

  // The second loss opens the reselect, and the same visit may pick another mode.
  await spendFighting(page);
  await toResult(page);
  await page.locator('#versus-reselect').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-boxer');
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
});

/**
 * #489: the Versus canvas exposes the round's simulation clock on every fighting
 * frame, so the dash evidence can time a gap, a crossing and a catch. The clock
 * is finite and nondecreasing; equal neighbours are the hitstop holds.
 */
test('the Versus fight canvas exposes its round clock while fighting', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'the CPU route is driven on the desktop viewport');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 670 });
  await openCpuMatch(page);

  const arena = page.locator('#arena');
  const times: number[] = [];
  for (let i = 0; i < 30; i++) {
    await page.clock.runFor(100);
    if ((await arena.getAttribute('data-phase')) !== 'fighting') continue;
    times.push(Number(await arena.getAttribute('data-time')));
  }
  expect(times.length).toBeGreaterThan(0);
  expect(times.every(Number.isFinite), 'every fighting sample carries a finite clock').toBe(true);
  expect(times.every((value, index) => index === 0 || value >= times[index - 1]!), 'the clock never runs backwards').toBe(true);
  expect(times.at(-1)!, 'the clock advances with the round').toBeGreaterThan(times[0]!);
});

/**
 * The reported route (#456): Settings → EN, Play Together → Against CPU →
 * P1 → Ready, with the art list request held back. The whole loading card —
 * button, note and exit — answers in the Settings language before the match
 * starts, and the match still starts once the art arrives.
 */
test('the versus loading card follows the Settings language while the art list is delayed', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'the CPU route is driven on the desktop viewport');
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  let held = true;
  await page.route('**/art/fight/manifest.json', async route => {
    if (!held) { await route.continue().catch(() => undefined); return; }
    held = false;
    await released;
    await route.continue().catch(() => undefined);
  });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.locator('#settings').click();
  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-back').click();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await page.locator('#versus-seat-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await confirmArenaStep(page);

  const card = page.locator('#intro-card');
  await expect(card).toBeVisible();
  await expect(page.locator('#start')).toHaveText('LOADING ARTWORK…');
  await expect(page.locator('#start')).toBeDisabled();
  await expect(page.locator('#load-status')).toHaveText('Preparing the yard and the fighters.');
  await expect(page.locator('#load-quit')).toBeVisible();
  await expect(page.locator('#load-quit')).toHaveText('MENU');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.screenshot({ path: info.outputPath('versus-loading-en.png') });

  release();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await expect(card).toBeHidden();
});
