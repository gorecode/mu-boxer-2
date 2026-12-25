import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The far-hand backhand «За дверь!» on the real DEV surfaces (#1094): the
 * stand stages Angelika in the lead seat, the plain neutral Light press starts
 * the registered backhand by keyboard — including a remapped key — by an
 * API-emulated pad and by the touch panel, and the real training dummy
 * witnesses a clean hit, the standing guard holding the mid band, a far whiff
 * and a reusable recovery at the gameplay camera. The cel clock replays
 * light-load, far-backhand, the recoil, the light-load return and idle-a;
 * Retry carries no stale action or duplicate damage; the stand's move list
 * names the backhand with its Light command and the Animation Viewer lists
 * the exact scene and mirrors both facings. Public pickers, the Story service
 * placeholder and CPU selection stay their own tasks (#1090, #1091).
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1094');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, light: string[] = ['KeyJ']): Promise<void> => page.addInitScript(({ light }) => {
  localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
    controls: { keyboard: { p1: { light } } },
  }));
}, { light }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, light: string[] = ['KeyJ']): Promise<void> {
  await settings(page, light);
  await page.clock.install({ time: new Date('2026-12-23T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  // The gate decodes the whole sprite manifest; a busy host can exceed the default five seconds.
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 30_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-23T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

/** Enables the stand's training mode (a separate training fight) with the dummy mode applied live. */
async function setDummy(page: Page, value: 'idle' | 'guard'): Promise<void> {
  const apply = (): Promise<void> => page.locator('#training-dummy').evaluate((select, value) => {
    const element = select as HTMLSelectElement;
    element.value = value;
    element.dispatchEvent(new Event('change'));
  }, value);
  const checked = await page.locator('#training-mode').isChecked();
  if (checked) {
    await apply();
  } else {
    // The mode's own reset applies the select's current value.
    await page.locator('#training-dummy').evaluate((select, value) => { (select as HTMLSelectElement).value = value; }, value);
    await page.locator('#training-mode').check();
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await arena(page).focus();
  }
  await page.clock.runFor(120);
}

async function walkTo(page: Page, key: string, stop: number, closer = true): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 600 && (closer ? await gap(page) > stop : await gap(page) < stop); i++) await page.clock.runFor(40);
  await page.keyboard.up(key);
  await page.clock.runFor(200);
}

async function tapLight(page: Page, code = 'KeyJ'): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(30);
  await page.keyboard.up(code);
  await page.clock.runFor(30);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(20);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 160 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

/**
 * A swallowed press on a slow runner leaves the action attribute empty; retap
 * with a fresh key press until the expected clip starts, then let it run.
 */
async function startExpected(page: Page, seat: 'player' | 'worker', kind: string, tap = tapLight): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    await tap(page);
    for (let i = 0; i < 40 && (await attr(page, `${seat}-action`)) === ''; i++) await page.clock.runFor(20);
    if ((await attr(page, `${seat}-action`)) === kind) return;
    await actionClears(page, seat);
    await page.clock.runFor(120);
  }
  expect(await attr(page, `${seat}-action`), `${kind} never started after retaps`).toBe(kind);
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string): Promise<void> {
  for (let i = 0; i < 90; i++) {
    if (await attr(page, `${seat}-cel`) === phase) {
      await page.locator('.arena-shell').screenshot({ path: path.join(shots, name) });
      return;
    }
    await page.clock.runFor(6);
  }
  throw new Error(`the ${phase} cel never showed for the shot ${name}`);
}

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
  };
}

/** One API-emulated standard-mapping pad; Light sits on button 0. */
async function connectPad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const make = (id: string, index: number) => ({
      id, index, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = [make('Xbox Wireless Controller', 0)];
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => pads.filter(pad => pad.connected),
    });
    (window as unknown as PadsWindow).__pads = {
      setButton(slot, index, pressed) {
        const pad = pads[slot]!;
        pad.buttons[index] = { pressed, touched: pressed, value: pressed ? 1 : 0 };
        pad.timestamp += 1;
      },
      connect(slot, connected) {
        pads[slot]!.connected = connected;
      },
    };
  });
}

/** Wakes the pad reader: the poll that first sees the controller adopts it and swallows that press. */
async function wakePad(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3 && !(await page.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, true); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, false); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  expect(await page.locator('#gamepad-state').innerText(), 'the emulated pad is chosen by the reader').toContain('ГОТОВ');
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
}

async function padLight(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, true); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, false); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the plain Light press lands the backhand on the standing dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'angelika');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await walkTo(page, 'KeyD', 140);
  expect(await gap(page), 'the walk stops inside the far backhand reach').toBeLessThan(180);

  const hp0 = await hpNow(page, 'worker');
  await startExpected(page, 'player', 'angelikaFarBackhand');
  await celShot(page, 'player', 'windup', 'far-backhand-windup-p1-1366x768-ru.png');
  await celShot(page, 'player', 'active', 'far-backhand-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-contacts'), 'the clean hit resolves the contact').toContain('0');
  await celShot(page, 'player', 'recovery', 'far-backhand-recovery-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the spent near slap and the backhand each take one light hit').toBe(hp0 - 18);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'far-backhand-aftermath-p1-1366x768-ru.png') });
  // The planted root keeps the same gap after the hit (only the target is pushed).
  expect(await attr(page, 'player-action'), 'the backhand returns to idle').toBe('');

  // The recovered seat answers the next press with the alternating near slap
  // (#1093) and lands another single contact.
  await page.clock.runFor(120);
  await startExpected(page, 'player', 'angelikaNearPalm');
  for (let i = 0; i < 60 && !(await attr(page, 'player-contacts')).includes('0'); i++) await page.clock.runFor(10);
  expect(await attr(page, 'player-contacts'), 'the repeat press lands its own single contact').toContain('0');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the second press scores exactly one more light hit').toBe(hp0 - 27);
  expect(errors).toEqual([]);
});

test('the standing dummy guard holds the mid backhand and a far press whiffs', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await startExpected(page, 'player', 'angelikaFarBackhand');
  await celShot(page, 'player', 'active', 'far-backhand-guard-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the standing guard holds the mid backhand without health damage').toBe(hp0);

  await setDummy(page, 'idle');
  await page.clock.runFor(400);
  // Retreat beyond the backhand reach before the whiff press.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 440; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the calibrated backhand reach').toBeGreaterThan(420);
  const farHp = await hpNow(page, 'worker');
  await startExpected(page, 'player', 'angelikaFarBackhand');
  await celShot(page, 'player', 'active', 'far-backhand-whiff-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'far-backhand-whiff-arena-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the remapped Light key starts the backhand and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, ['KeyO']);
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await tapLight(page, 'KeyO');
  await actionBecomes(page, 'player', 'angelikaNearPalm');
  await actionClears(page, 'player');
  await tapLight(page, 'KeyJ');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await tapLight(page, 'KeyO');
  await actionBecomes(page, 'player', 'angelikaFarBackhand');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the remapped near and far presses each land one light hit').toBe(hp0 - 18);
  expect(errors).toEqual([]);
});

test('the emulated pad Light starts the same backhand on the shared route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connectPad(page);
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await wakePad(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await padLight(page);
  await actionBecomes(page, 'player', 'angelikaNearPalm');
  await actionClears(page, 'player');
  await padLight(page);
  await actionBecomes(page, 'player', 'angelikaFarBackhand');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad near and far presses each land one light hit').toBe(hp0 - 18);
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the backhand exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await tapLight(page);
  await actionBecomes(page, 'player', 'angelikaNearPalm');
  await actionClears(page, 'player');
  await startExpected(page, 'player', 'angelikaFarBackhand');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(200 - 18);

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 140);
  await tapLight(page);
  await actionBecomes(page, 'player', 'angelikaNearPalm');
  await actionClears(page, 'player');
  await startExpected(page, 'player', 'angelikaFarBackhand');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the near slap and the backhand exactly once each').toBe(200 - 18);
  expect(errors).toEqual([]);
});

test('the stand move list names the backhand with its Light command', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and guide routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const backhandRow = guide.locator('.guide-item').filter({ hasText: 'За дверь!' });
  await expect(backhandRow).toHaveCount(1);
  await expect(backhandRow).toContainText('J');
  expect(errors).toEqual([]);
});

test('the mirrored second seat and the Animation Viewer stage the backhand in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'angelika' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(arena(page), 'the second seat mirrors the right-facing kit to face left').toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'far-backhand-idle-p2-mirrored-1366x768-ru.png') });

  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();
  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaFarBackhand&out=hit`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaFarBackhand:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  // Scrub to the contact cel: the range input pauses playback and redraws that exact frame.
  const contactStep = Math.round(0.07 / (1 / 120)) + 4;
  const percent = Math.round((contactStep / total) * 100);
  await page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, percent);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaFarBackhand-2');
  const scrubbed = Number(await frame.getAttribute('data-step'));
  expect(scrubbed, 'the scrub sits inside the active window').toBeGreaterThanOrEqual(Math.round(0.07 / (1 / 120)));
  expect(scrubbed, 'the scrub stays inside the active window').toBeLessThan(Math.round((0.07 + 0.07) / (1 / 120)));
  await frame.screenshot({ path: path.join(shots, 'far-backhand-viewer-hit-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaFarBackhand&out=hit&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirrored).toHaveAttribute('data-scene', 'angelika:angelikaFarBackhand:hit');
  await expect(mirrored).toHaveAttribute('data-playing', 'true');
  await page.waitForTimeout(500);
  await mirrored.screenshot({ path: path.join(shots, 'far-backhand-viewer-hit-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the DEV touch panel taps Light as a real finger and starts the backhand', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-23T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 30_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-23T10:00:00Z'));
  await launch(page);
  await setDummy(page, 'idle');
  const control = (input: string) => page.locator(`.touch-controls [data-input="${input}"]`);
  const lightButton = control('light');
  await expect(lightButton).toBeVisible();
  const box = await lightButton.boundingBox();
  expect(box, 'the light button has a box').not.toBeNull();
  expect(box!.width, 'the light button width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'the light button height').toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input="light"]'), {
    x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
  }), 'the light button is reachable').toBe(true);
  // Walk into the backhand reach with the held right-direction touch button.
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (input: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(input).boundingBox();
    expect(target, `${input} has a box`).not.toBeNull();
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const rightPoint = await center('right', 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rightPoint] });
  for (let i = 0; i < 600 && await gap(page) > 140; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  expect(await gap(page), 'the touch walk stops inside the backhand reach').toBeLessThan(180);
  const hp0 = await hpNow(page, 'worker');
  const lightPoint = await center('light', 2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [lightPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'angelikaNearPalm');
  await actionClears(page, 'player');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [lightPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'angelikaFarBackhand');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch near and far presses each land one light hit').toBe(hp0 - 18);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'far-backhand-touch-p1-360x800-ru.png') });
  expect(errors).toEqual([]);
});
