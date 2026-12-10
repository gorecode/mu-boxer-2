import { expect, test, type Page } from '@playwright/test';

interface ViewState {
  time: number; tick: number; scale: number; left: number; top: number;
  playerX: number; playerY: number; workerX: number; workerY: number;
  playerHp: number; workerHp: number; paused: boolean;
}

async function open(page: Page, reduced = false): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T10:00:00Z') });
  if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./camera-lab.html');
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 15000 });
  await page.clock.pauseAt(new Date('2026-11-29T10:10:00Z'));
  await page.clock.runFor(200);
  return errors;
}

async function pause(page: Page): Promise<void> {
  if ((await page.locator('#play').textContent()) !== 'ПРОДОЛЖИТЬ') await page.locator('#play').click();
  await page.clock.runFor(40);
}

/** Opens the settings panel; the seat selectors live beside the other lab settings (#515). */
async function openPanel(page: Page): Promise<void> {
  const panel = page.locator('details.lab-panel');
  if (!(await panel.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await page.locator('.lab-panel > summary').click();
  }
}

async function setRange(page: Page, selector: string, value: number): Promise<void> {
  await page.locator(selector).evaluate((element, next) => {
    const input = element as HTMLInputElement;
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

async function state(page: Page, selector: string): Promise<ViewState> {
  const canvas = page.locator(selector);
  const read = async (name: string): Promise<number> => Number(await canvas.getAttribute(`data-${name}`));
  return {
    time: await read('time'), tick: await read('tick'), scale: await read('scale'), left: await read('left'), top: await read('top'),
    playerX: await read('player-x'), playerY: await read('player-y'), workerX: await read('worker-x'), workerY: await read('worker-y'),
    playerHp: await read('player-hp'), workerHp: await read('worker-hp'), paused: (await canvas.getAttribute('data-paused')) === 'true',
  };
}

function expectSameSimulation(a: ViewState, b: ViewState): void {
  expect(b.time).toBe(a.time); expect(b.tick).toBe(a.tick);
  expect(b.playerX).toBe(a.playerX); expect(b.playerY).toBe(a.playerY);
  expect(b.workerX).toBe(a.workerX); expect(b.workerY).toBe(a.workerY);
  expect(b.playerHp).toBe(a.playerHp); expect(b.workerHp).toBe(a.workerHp);
  expect(b.paused).toBe(a.paused);
}

function expectSafeWindow(s: ViewState): void {
  const left = s.left, top = s.top, right = left + 1600 / s.scale, bottom = top + 900 / s.scale;
  expect(s.scale).toBeGreaterThanOrEqual(1);
  expect(left).toBeGreaterThanOrEqual(-1e-6); expect(top).toBeGreaterThanOrEqual(-1e-6);
  expect(right).toBeLessThanOrEqual(1600 + .02); expect(bottom).toBeLessThanOrEqual(900 + .02);
  for (const x of [s.playerX, s.workerX]) {
    const screen = (x - left) * s.scale;
    expect(screen).toBeGreaterThanOrEqual(-.02); expect(screen).toBeLessThanOrEqual(1600 + .02);
  }
  for (const y of [s.playerY, s.workerY]) {
    const screen = (820 - y - top) * s.scale;
    expect(screen).toBeGreaterThanOrEqual(-.02); expect(screen).toBeLessThanOrEqual(900 + .02);
  }
}

test('one simulation drives both views, the camera window is safe, pause and seek do not add time', async ({ page }) => {
  const errors = await open(page);
  await page.locator('#scenario').selectOption('strikes');
  await page.clock.runFor(900);
  await pause(page);
  const base = await state(page, '#baseline'), camera = await state(page, '#camera');
  expectSameSimulation(base, camera);
  expect(base.scale).toBe(1); expect(base.left).toBe(0); expect(base.top).toBe(0);
  expect(camera.scale).toBeGreaterThan(1);
  expectSafeWindow(camera);
  await expect(page.locator('#camera-scale')).toHaveText(/×1\.\d\d/);

  const frozen = camera.time;
  await page.clock.runFor(1200);
  expect((await state(page, '#baseline')).time).toBe(frozen);
  expect((await state(page, '#camera')).time).toBe(frozen);

  await setRange(page, '#seek', 500);
  const seeked = await state(page, '#camera'), seekedBase = await state(page, '#baseline');
  expectSameSimulation(seekedBase, seeked);
  expect(seeked.time).toBeCloseTo(1.4, 2);
  expect(seeked.tick).toBe(168);
  expectSafeWindow(seeked);

  await page.locator('#restart').click();
  await page.clock.runFor(1000);
  const restarted = await state(page, '#camera');
  expect(restarted.paused).toBe(false);
  expect(restarted.time).toBeGreaterThan(.85); expect(restarted.time).toBeLessThan(1.15);
  expect(errors).toEqual([]);
});

test('baseline settings reproduce the fixed frame pixel for pixel; zoom changes only the camera view', async ({ page }) => {  const errors = await open(page);
  await page.locator('#scenario').selectOption('specials');
  await page.clock.runFor(700);
  await pause(page);
  await page.locator('#to-baseline').click();
  await page.clock.runFor(40);
  const [base, camera] = await page.evaluate(() => [
    (document.querySelector('#baseline') as HTMLCanvasElement).toDataURL(),
    (document.querySelector('#camera') as HTMLCanvasElement).toDataURL(),
  ]);
  expect(camera).toBe(base);
  await expect(page.locator('#zoom-label')).toHaveText('×1.00');
  await expect(page.locator('#inertia-label')).toHaveText('0 мс');

  await setRange(page, '#zoom', 125);
  await page.clock.runFor(40);
  const [baseZoomed, cameraZoomed] = await page.evaluate(() => [
    (document.querySelector('#baseline') as HTMLCanvasElement).toDataURL(),
    (document.querySelector('#camera') as HTMLCanvasElement).toDataURL(),
  ]);
  expect(cameraZoomed).not.toBe(baseZoomed);
  expect((await state(page, '#camera')).scale).toBeGreaterThan(1);
  expect((await state(page, '#baseline')).scale).toBe(1);
  expect(errors).toEqual([]);
});

test('reduced motion keeps a stable baseline view in both panes', async ({ page }) => {
  const errors = await open(page, true);
  await page.locator('#scenario').selectOption('strikes');
  await page.clock.runFor(600);
  await pause(page);
  const base = await state(page, '#baseline'), camera = await state(page, '#camera');
  expectSameSimulation(base, camera);
  expect(camera.scale).toBe(1); expect(camera.left).toBe(0); expect(camera.top).toBe(0);
  const [a, b] = await page.evaluate(() => [
    (document.querySelector('#baseline') as HTMLCanvasElement).toDataURL(),
    (document.querySelector('#camera') as HTMLCanvasElement).toDataURL(),
  ]);
  expect(b).toBe(a);
  await expect(page.locator('#status')).toContainText('уменьшенное движение');
  expect(errors).toEqual([]);
});

test('hidden page pauses, the K.O. overlay is screen-space and narrow layout does not overflow', async ({ page }) => {
  const errors = await open(page);
  await page.locator('#scenario').selectOption('ko');
  await setRange(page, '#seek', 700);
  // On a phone the camera pane is behind the honest A/B switch, so show it like a user would.
  const altLabel = page.locator('.ab-switch .ab-option span').nth(1);
  if (await altLabel.isVisible()) await altLabel.click();
  await expect(page.locator('.view-camera [data-ko]')).toBeVisible();
  const baselineKo = page.locator('.view:first-child [data-ko]');
  if (await page.locator('.ab-switch').isVisible()) await expect(baselineKo).not.toHaveAttribute('hidden', '');
  else await expect(baselineKo).toBeVisible();
  expectSafeWindow(await state(page, '#camera'));

  await setRange(page, '#seek', 100);
  await page.locator('#play').click();
  await page.clock.runFor(400);
  const before = await state(page, '#camera');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('#baseline')).toHaveAttribute('data-paused', 'true');
  await page.clock.runFor(800);
  expect((await state(page, '#camera')).time).toBe(before.time);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.clock.runFor(40);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const panes = await page.evaluate(() => Array.from(document.querySelectorAll('.views .view .frame')).map((frame) => {
    const rect = frame.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }));
  expect(panes).toHaveLength(2);
  expect(panes[0]!.width).toBeGreaterThan(300);
  expect(panes[1]!.x).toBeCloseTo(panes[0]!.x, 0);
  expect(panes[1]!.y).toBeCloseTo(panes[0]!.y, 0);
  expect(panes[1]!.width).toBeCloseTo(panes[0]!.width, 0);
  expect(errors).toEqual([]);
});

test('a registry lineup stages both panes: the officer falls back to the neutral preview with an explanation', async ({ page }) => {
  const errors = await open(page);
  await openPanel(page);
  await page.locator('#scenario').selectOption('strikes');
  // The idle-only Officer cannot run the strikes: activation resolves before the rebuild (#515).
  await page.locator('#lineup-p1').selectOption('officer');
  await expect(page.locator('#scenario')).toHaveValue('preview');
  await expect(page.locator('#lineup-note')).toBeVisible();
  await expect(page.locator('#lineup-note')).toContainText('УЧАСТКОВЫЙ');
  await expect(page.locator('#lineup-note')).toContainText('джеб');
  for (const pane of ['#baseline', '#camera']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p1', 'officer');
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'worker');
  }
  await expect(page.locator('[data-player-name]').first()).toHaveText('УЧАСТКОВЫЙ');
  await expect(page.locator('[data-worker-name]').first()).toHaveText('РАБОЧИЙ');

  // Both panes draw the same officer simulation; a compatible pick clears the note.
  await page.locator('#lineup-p2').selectOption('officer');
  await expect(page.locator('#lineup-note')).toBeHidden();
  await expect(page.locator('#scenario')).toHaveValue('preview');
  await pause(page);
  await setRange(page, '#seek', 250);
  await page.clock.runFor(40);
  const officerPair = await page.evaluate(() => (document.querySelector('#baseline') as HTMLCanvasElement).toDataURL());
  await page.locator('#lineup-p1').selectOption('boxer');
  await expect(page.locator('#scenario')).toHaveValue('preview');
  await setRange(page, '#seek', 250);
  await page.clock.runFor(40);
  const workerOpponent = await page.evaluate(() => (document.querySelector('#baseline') as HTMLCanvasElement).toDataURL());
  expect(officerPair).not.toBe(workerOpponent);
  await expect(page.locator('#baseline')).toHaveAttribute('data-lineup-p1', 'boxer');
  await expect(page.locator('#baseline')).toHaveAttribute('data-lineup-p2', 'officer');
  expect(errors).toEqual([]);
});

test('a compatible lineup keeps the authored scenario: the officer walks the approach for real', async ({ page }) => {
  const errors = await open(page);
  await openPanel(page);
  await page.locator('#lineup-p1').selectOption('officer');
  await expect(page.locator('#lineup-note')).toBeHidden();
  await page.locator('#scenario').selectOption('approach');
  await expect(page.locator('#scenario')).toHaveValue('approach');
  await expect(page.locator('#lineup-note')).toBeHidden();
  await pause(page);
  await setRange(page, '#seek', 300);
  await page.clock.runFor(40);
  const walked = await state(page, '#baseline');
  expect(walked.time).toBeCloseTo(1.26, 2);
  expect(walked.playerX).toBeGreaterThan(600);
  const officerWalk = await page.evaluate(() => (document.querySelector('#baseline') as HTMLCanvasElement).toDataURL());
  await page.locator('#lineup-p1').selectOption('boxer');
  await setRange(page, '#seek', 300);
  await page.clock.runFor(40);
  const boxerWalk = await page.evaluate(() => (document.querySelector('#baseline') as HTMLCanvasElement).toDataURL());
  expect(officerWalk).not.toBe(boxerWalk);
  await expect(page.locator('#baseline')).toHaveAttribute('data-lineup-p1', 'boxer');
  await page.locator('#restart').click();
  await page.clock.runFor(600);
  const restarted = await state(page, '#camera');
  expect(restarted.paused).toBe(false);
  expect(restarted.time).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
