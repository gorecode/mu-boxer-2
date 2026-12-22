import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The standing rear-kick boot on the real DEV surfaces (#1031): the stand
 * stages Grandma in the lead seat, the plain neutral Rear Kick press starts
 * the registered boot by keyboard — including a remapped key — by an
 * API-emulated pad and by the touch panel, and the real training dummy
 * witnesses a clean hit, a whiff from beyond the reach and the guard dummy
 * holding the mid band at the gameplay camera. The held crouch answers the
 * Down + Rear Kick press with the crouching sweep (#1035), Retry carries no
 * stale action or duplicate damage, the
 * stand's move list names the boot with its Rear Kick command, and the
 * Animation Viewer lists the exact scene and mirrors the contact cel.
 * Public pickers, the Story queue and CPU selection stay their own tasks
 * (#1020, #1026).
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1031');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, rearKick: string[] = ['KeyM']): Promise<void> => page.addInitScript(({ rearKick }) => {
  localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
    controls: { keyboard: { p1: { rearKick } } },
  }));
}, { rearKick }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, rearKick: string[] = ['KeyM']): Promise<void> {
  await settings(page, rearKick);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-22T10:00:00Z'));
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

async function tapKick(page: Page, code = 'KeyM'): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(30);
  await page.keyboard.up(code);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(20);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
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

/** One API-emulated standard-mapping pad; the Rear Kick sits on button 3. */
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
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 3, true); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 3, false); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  expect(await page.locator('#gamepad-state').innerText(), 'the emulated pad is chosen by the reader').toContain('ГОТОВ');
  // Let the adopted press drain: the swallowed hold releases and no action starts.
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
}

async function padKick(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 3, true); });
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 3, false); });
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the plain Rear Kick press lands the boot on the standing dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 170);
  expect(await gap(page), 'the walk stops inside the boot reach').toBeLessThan(190);

  const hp0 = await hpNow(page, 'worker');
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaBoot');
  await celShot(page, 'player', 'active', 'boot-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-contacts'), 'the clean hit resolves the contact').toContain('0');
  for (let i = 0; i < 160 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the boot completes into the idle').toBe('');
  expect(await hpNow(page, 'worker'), 'the clean hit takes exactly the boot damage').toBe(hp0 - 12);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'boot-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the training guard holds the mid boot, a far press whiffs and the held crouch refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 170);
  const hp0 = await hpNow(page, 'worker');
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaBoot');
  for (let i = 0; i < 160 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the standing guard holds the mid boot without health damage').toBe(hp0);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'boot-guard-p1-1366x768-ru.png') });

  // The held crouch hands the Rear Kick press to the registered crouching
  // sweep (#1035); the committed move finishes inside the held crouch.
  await page.keyboard.down('KeyS');
  await tapKick(page);
  let sweepStarted = false;
  for (let i = 0; i < 60 && !sweepStarted; i++) {
    sweepStarted = (await attr(page, 'player-action')) === 'grandmaLowSweep';
    if (!sweepStarted) await page.clock.runFor(20);
  }
  expect(sweepStarted, 'the held crouch hands the Rear Kick press to the crouching sweep').toBe(true);
  for (let i = 0; i < 160 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the crouched sweep completes inside the held crouch').toBe('');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(200);

  await setDummy(page, 'idle');
  await page.clock.runFor(600);
  // Retreat beyond the boot reach before the whiff press.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the boot reach').toBeGreaterThan(280);
  const farHp = await hpNow(page, 'worker');
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaBoot');
  await celShot(page, 'player', 'active', 'boot-pose-p1-1366x768-ru.png');
  for (let i = 0; i < 160 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  expect(await attr(page, 'player-action'), 'the whiff completes its ordinary recovery').toBe('');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'boot-whiff-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the emulated pad Rear Kick press starts the same boot on the shared route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connectPad(page);
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await wakePad(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 170);
  const hp0 = await hpNow(page, 'worker');
  await padKick(page);
  await actionBecomes(page, 'player', 'grandmaBoot');
  for (let i = 0; i < 160 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the pad press lands the same single contact').toBe(hp0 - 12);
  expect(errors).toEqual([]);
});

test('the remapped Rear Kick key starts the boot and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' }, ['KeyO']);
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 170);
  const hp0 = await hpNow(page, 'worker');
  await tapKick(page, 'KeyM');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await tapKick(page, 'KeyO');
  await actionBecomes(page, 'player', 'grandmaBoot');
  for (let i = 0; i < 160 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the remapped press lands the same boot').toBe(hp0 - 12);
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the boot exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 170);
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaBoot');
  for (let i = 0; i < 160 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker')).toBe(200 - 12);

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 170);
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaBoot');
  for (let i = 0; i < 160 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the retry lands the boot exactly once').toBe(200 - 12);
  expect(errors).toEqual([]);
});

test('the stand move list names the boot with its Rear Kick command and the viewer mirrors the contact cel', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  // The kicks catalog sits behind its own group tab.
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const bootRow = guide.locator('.guide-item').filter({ hasText: 'Освободите проход' });
  await expect(bootRow).toHaveCount(1);
  await expect(bootRow).toContainText('M');
  await page.keyboard.press('Escape');
  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();

  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaBoot`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', /^grandma:grandmaBoot/);
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer lists the boot scene').toContain('grandmaBoot');
  // Scrub to the contact cel: the range input pauses the playback and redraws that exact frame.
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  const contactStep = Math.round(0.13 / (1 / 120)) + 4;
  const percent = Math.round((contactStep / total) * 100);
  await page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, percent);
  await expect(frame).toHaveAttribute('data-sprite', 'grandmaBoot-1');
  const scrubbed = Number(await frame.getAttribute('data-step'));
  expect(scrubbed, 'the scrub sits inside the active contact window').toBeGreaterThanOrEqual(Math.round(0.13 / (1 / 120)));
  expect(scrubbed, 'the scrub stays inside the active contact window').toBeLessThan(Math.round((0.13 + 0.09) / (1 / 120)));
  await frame.screenshot({ path: path.join(shots, 'boot-mirrored-viewer-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Practice touch taps the Rear Kick button as real fingers and starts the boot', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('grandma');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-22T10:00:00Z'));
  await launch(page);
  await setDummy(page, 'idle');
  const control = (input: string) => page.locator(`.touch-controls [data-input="${input}"]`);
  const kickButton = control('rearKick');
  await expect(kickButton).toBeVisible();
  const box = await kickButton.boundingBox();
  expect(box, 'the rear-kick button has a box').not.toBeNull();
  expect(box!.width, 'the rear-kick button width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'the rear-kick button height').toBeGreaterThanOrEqual(40);
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input="rearKick"]'), {
    x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
  }), 'the rear-kick button is reachable').toBe(true);
  // Walk into the reach with the held right-direction touch button.
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (input: string): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(input).boundingBox();
    expect(target, `${input} has a box`).not.toBeNull();
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id: 1 };
  };
  const rightPoint = await center('right');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rightPoint] });
  for (let i = 0; i < 600 && await gap(page) > 170; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  expect(await gap(page), 'the touch walk stops inside the boot reach').toBeLessThan(190);
  const kickPoint = await center('rearKick');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [kickPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'grandmaBoot');
  for (let i = 0; i < 160 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the touch press lands the same single contact').toBe(200 - 12);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'boot-touch-p1-360x800-ru.png') });
  expect(errors).toEqual([]);
});
