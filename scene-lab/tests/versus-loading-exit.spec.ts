import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { chooseCpuOpponent, confirmArenaStep } from './versus-arena-step.ts';

/**
 * Issue #774: the Versus loading card keeps the shell's localized Menu exit
 * visible and reachable while the art manifest is pending. Leaving cancels the
 * pending load, a late response cannot start the abandoned match, and a fresh
 * Versus launch still reaches the countdown. The failure recovery keeps its
 * retry and menu actions.
 */
const origin = harness.previewBase;
const gameUrl = `${origin}/game.html?renderScale=0.25`;

/** Records every art request so an abandoned load can be proven silent. */
function artRequestLog(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/art/fight/')) requests.push(url.split('/').pop() ?? url);
  });
  return requests;
}

/** Holds the first matching response until released. */
async function holdFirstResource(page: Page, pattern = '**/art/fight/manifest.json'): Promise<{ started: Promise<void>; release: () => void }> {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const hit = new Promise<void>(resolve => { started = resolve; });
  let first = true;
  await page.route(pattern, async route => {
    if (!first) { await route.continue().catch(() => undefined); return; }
    first = false;
    started();
    await gate;
    await route.continue().catch(() => undefined);
  });
  return { started: hit, release };
}

async function expectReachable(page: Page, selector: string, minSize = 44): Promise<void> {
  const box = await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) throw new Error(`Missing ${sel}`);
    const r = element.getBoundingClientRect();
    const shell = document.querySelector('.arena-shell')?.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height,
      innerWidth: window.innerWidth, innerHeight: window.innerHeight,
      shell: shell ? { top: shell.top, bottom: shell.bottom, left: shell.left, right: shell.right } : null,
      hit: !!hit && (hit === element || element.contains(hit)),
    };
  }, selector);
  expect(box.top, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(box.bottom, `${selector} bottom`).toBeLessThanOrEqual(box.innerHeight + 0.5);
  expect(box.left, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(box.right, `${selector} right`).toBeLessThanOrEqual(box.innerWidth + 0.5);
  if (minSize > 0) {
    expect(box.width, `${selector} width`).toBeGreaterThanOrEqual(minSize);
    expect(box.height, `${selector} height`).toBeGreaterThanOrEqual(minSize);
  }
  expect(box.shell, `${selector} arena shell`).not.toBeNull();
  expect(box.top, `${selector} inside arena`).toBeGreaterThanOrEqual(box.shell!.top - 0.5);
  expect(box.bottom, `${selector} inside arena`).toBeLessThanOrEqual(box.shell!.bottom + 0.5);
  expect(box.hit, `${selector} is not covered`).toBe(true);
}

async function launchCpuVersus(page: Page, touch = false): Promise<void> {
  const activate = (selector: string) => touch ? page.locator(selector).tap() : page.locator(selector).click();
  await activate('#versus');
  await expect(page.locator('#versus-select')).toBeVisible();
  await activate('#versus-mode-cpu');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await activate('#versus-seat-p1');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await activate('#versus-ready-p1');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await chooseCpuOpponent(page, 'worker', { touch });
  await confirmArenaStep(page, { touch });
  await expect(page.locator('.versus-fight')).toBeVisible();
}

async function expectMenuWithVersusFocus(page: Page): Promise<void> {
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#versus')).toBeFocused();
  await expect(page.locator('.versus-fight')).toHaveCount(0);
}

test('the held Versus load exposes the English Menu exit; keyboard activation cancels the load and a fresh match starts', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard route on the desktop project');
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequestLog(page);
  const held = await holdFirstResource(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(gameUrl);

  // The reported route: Settings → EN, then Play Together → Against CPU → P1 → Worker → Ready.
  await page.locator('#settings').click();
  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-back').click();
  await launchCpuVersus(page);
  await held.started;

  const exit = page.locator('#load-quit');
  await expect(exit).toBeVisible();
  await expect(exit).toHaveText('MENU');
  await expect(page.locator('#start')).toHaveText('LOADING ARTWORK…');
  await expect(page.locator('#load-status')).toHaveText('Preparing the yard and the fighters.');
  await expectReachable(page, '#load-quit');
  await page.screenshot({ path: info.outputPath('versus-loading-exit-en-1366x768.png') });

  // Real keyboard input: Tab reaches the visible exit and Enter activates it.
  for (let i = 0; i < 8 && await page.evaluate(() => document.activeElement?.id !== 'load-quit'); i += 1) {
    await page.keyboard.press('Tab');
  }
  await expect(exit).toBeFocused();
  await page.keyboard.press('Enter');
  await expectMenuWithVersusFocus(page);

  // Releasing the old manifest cannot start the abandoned match or request images.
  const artAtExit = requests.length;
  held.release();
  await page.waitForTimeout(400);
  await expectMenuWithVersusFocus(page);
  expect(requests.length, 'the old load requests no further art').toBe(artAtExit);
  expect(requests.filter(name => name === 'manifest.json')).toHaveLength(1);

  // A fresh Versus launch reaches the live countdown.
  await page.keyboard.press('Enter');
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'worker');
  await confirmArenaStep(page);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await expect(page.locator('#pause')).toHaveAccessibleName('PAUSE');
  await page.locator('#pause').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#pause')).toHaveAccessibleName('RESUME');
  expect(errors).toEqual([]);
});

test('the held Versus load exposes the Russian Menu exit and Escape returns to the menu', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard route on the desktop project');
  test.setTimeout(90_000);
  const requests = artRequestLog(page);
  const held = await holdFirstResource(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(gameUrl);
  await launchCpuVersus(page);
  await held.started;

  const exit = page.locator('#load-quit');
  await expect(exit).toBeVisible();
  await expect(exit).toHaveText('В МЕНЮ');
  await expectReachable(page, '#load-quit');
  await page.screenshot({ path: info.outputPath('versus-loading-exit-ru-1280x800.png') });

  await page.keyboard.press('Escape');
  await expectMenuWithVersusFocus(page);
  const artAtExit = requests.length;
  held.release();
  await page.waitForTimeout(400);
  await expectMenuWithVersusFocus(page);
  expect(requests.length, 'the old load requests no further art').toBe(artAtExit);
  expect(requests.filter(name => name === 'manifest.json')).toHaveLength(1);
});

test('the held Versus load exit stays reachable across the layout viewport matrix', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'explicit viewport matrix on the desktop project');
  test.setTimeout(120_000);
  // 195x422 is the 390x844 touch viewport at 200% zoom: all three lines stay inside the arena.
  const sizes = [[195, 422], [320, 568], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    const requests = artRequestLog(page);
    const held = await holdFirstResource(page);
    await page.setViewportSize({ width, height });
    await page.goto(gameUrl);
    await launchCpuVersus(page);
    await held.started;
    await expect(page.locator('#load-quit')).toHaveText('В МЕНЮ');
    // The 320px page shell needs a few pixels of horizontal scroll at the 195px 200% zoom viewport.
    await page.locator('#load-quit').scrollIntoViewIfNeeded();
    await expectReachable(page, '#load-quit');
    const note = await page.evaluate(() => {
      const status = document.getElementById('load-status')!.getBoundingClientRect();
      const shell = document.querySelector('.arena-shell')!.getBoundingClientRect();
      return { visible: status.width > 0 && status.height > 0, insideShell: status.top >= shell.top - 0.5 && status.bottom <= shell.bottom + 0.5 };
    });
    expect(note, `${width}x${height} loading note stays visible in the arena`).toEqual({ visible: true, insideShell: true });
    // The page shell keeps a 320px minimum width; check overflow at and above it.
    if (width >= 320) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}x${height} no horizontal overflow`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expectMenuWithVersusFocus(page);
    const artAtExit = requests.length;
    held.release();
    await page.waitForTimeout(150);
    expect(requests.length, 'the old load requests no further art').toBe(artAtExit);
    expect(requests.filter(name => name === 'manifest.json')).toHaveLength(1);
    await page.unroute('**/art/fight/manifest.json');
  }
});

test('the failed Versus load keeps retry and menu reachable; retry starts a fresh match and menu exits', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'recovery route on the desktop project');
  test.setTimeout(90_000);
  let failing = true;
  await page.route('**/art/fight/manifest.json', route => failing
    ? route.fulfill({ status: 500, body: '' })
    : route.continue());
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(gameUrl);
  await launchCpuVersus(page);

  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  const retry = page.locator('#versus-retry');
  const quit = page.locator('#versus-error-quit');
  await expect(page.locator('.game-fight-host')).toHaveAttribute('inert');
  await expect(retry).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(quit).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(quit).toBeVisible();
  await expect(retry).toHaveText('Повторить');
  await expect(quit).toHaveText('В меню');
  await expectReachable(page, '#versus-retry', 0);
  await expectReachable(page, '#versus-error-quit', 0);
  await page.screenshot({ path: info.outputPath('versus-load-error-ru-1280x800.png') });

  // Retry launches the same CPU lineup again and reaches the countdown.
  failing = false;
  await page.keyboard.press('Enter');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#versus-quit').click();
  await expectMenuWithVersusFocus(page);

  // A second failure keeps the recovery menu action as the other way out.
  failing = true;
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'worker');
  await confirmArenaStep(page);
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await page.locator('#versus-error-quit').click();
  await expectMenuWithVersusFocus(page);
});

test('a Versus load can continue past twenty seconds while artwork arrives', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop delivery timing');
  await page.clock.install({ time: new Date('2026-12-28T08:00:00Z') });
  const firstName = 'boxer-2.webp';
  const first = await holdFirstResource(page, `**/art/fight/${firstName}`);
  const last = await holdFirstResource(page, '**/art/fight/worker-1.webp');
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-12-28T09:00:00Z'));
  await launchCpuVersus(page);
  try {
    await Promise.all([first.started, last.started]);
    await expect(page.locator('#load-status')).toContainText('Загружено');
    await page.clock.fastForward(14_000);
    const arrived = page.waitForEvent('requestfinished', request => request.url().endsWith(firstName));
    first.release();
    await arrived;
    await page.clock.runFor(100);
    await page.clock.fastForward(8_000);
    await expect(page.locator('body')).toHaveAttribute('data-load', 'loading');
    await expect(page.locator('#load-quit')).toBeVisible();
  } finally {
    first.release();
    last.release();
  }
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown');
  await expect(page.locator('body')).toHaveAttribute('data-load', 'ready');
});

test('twenty seconds without an asset response opens the Versus recovery and retries the same pair', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop delivery timing');
  await page.clock.install({ time: new Date('2026-12-28T08:00:00Z') });
  const held = await holdFirstResource(page);
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-12-28T09:00:00Z'));
  await launchCpuVersus(page);
  try {
    await held.started;
    await page.clock.fastForward(20_100);
    await expect(page.locator('body')).toHaveAttribute('data-load', 'error');
    await expect(page.locator('#versus-error-quit')).toBeVisible();
  } finally {
    held.release();
  }
  await page.locator('#versus-retry').click();
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown');
});

test('touch activates the Russian Menu exit during the held Versus load and a fresh touch match starts', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch-enabled mobile project');
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequestLog(page);
  const held = await holdFirstResource(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(gameUrl);
  await launchCpuVersus(page, true);
  await held.started;

  const exit = page.locator('#load-quit');
  await expect(exit).toBeVisible();
  await expect(exit).toHaveText('В МЕНЮ');
  await expectReachable(page, '#load-quit');
  await page.screenshot({ path: info.outputPath('versus-loading-exit-ru-touch-390x844.png') });
  // Rotating the already-open loading card keeps the exit reachable.
  await page.setViewportSize({ width: 844, height: 390 });
  await expectReachable(page, '#load-quit');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectReachable(page, '#load-quit');

  await exit.tap();
  await expectMenuWithVersusFocus(page);
  const artAtExit = requests.length;
  held.release();
  await page.waitForTimeout(400);
  await expectMenuWithVersusFocus(page);
  expect(requests.length, 'the old load requests no further art').toBe(artAtExit);
  expect(requests.filter(name => name === 'manifest.json')).toHaveLength(1);

  await page.locator('#versus').tap();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').tap();
  await page.locator('#versus-seat-p1').tap();
  await page.locator('#versus-ready-p1').tap();
  await chooseCpuOpponent(page, 'worker', { touch: true });
  await confirmArenaStep(page);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  expect(errors).toEqual([]);
});
