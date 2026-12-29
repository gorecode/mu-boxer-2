import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The crouching heavy palm on the real DEV surfaces (#1033): the stand stages
 * Grandma in the lead seat, the held Down + Heavy press starts the registered
 * rise by keyboard — including a remapped key — by an API-emulated pad and by
 * the touch panel, and the real training dummy witnesses a clean hit, the
 * standing guard holding the mid band and a whiff from beyond the short reach
 * at the gameplay camera. The windup, contact and recovery cels replay the
 * pinned frame sheet in order with the raised contact riding the upward region
 * and every phase keeping the crouched silhouette below the standing one; the
 * plain standing Heavy keeps the double palm, releasing Down during the
 * recovery finishes the move, a held Heavy never doubles the execution, and
 * Retry carries no stale action or duplicate damage. The stand's move list
 * names the rise with its Heavy command, and the Animation Viewer lists the
 * exact scene and mirrors both facings. Public pickers, the Story queue and
 * CPU selection stay their own tasks (#1020, #1026).
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1033');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, heavy: string[] = ['KeyK']): Promise<void> => page.addInitScript(({ heavy }) => {
  localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
    controls: { keyboard: { p1: { heavy } } },
  }));
}, { heavy }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, heavy: string[] = ['KeyK']): Promise<void> {
  await settings(page, heavy);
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

async function tapHeavy(page: Page, code = 'KeyK'): Promise<void> {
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

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 120 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string): Promise<void> {
  for (let i = 0; i < 90; i++) {
    if (await attr(page, `${seat}-cel`) === phase) {
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), name) });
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

/** One API-emulated standard-mapping pad; Heavy sits on button 2, D-pad Down on button 13. */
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
  // Let the adopted press drain: the swallowed hold releases and no action starts.
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
}

/** Holds D-pad Down, taps Heavy and releases the direction during the recovery. */
async function padRise(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, true); });
  await page.clock.runFor(40);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, true); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, false); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

test.beforeAll(() => {
});

test('the Down + Heavy press lands the rise on the standing dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  expect(await gap(page), 'the walk stops inside the short rise reach').toBeLessThan(160);

  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await celShot(page, 'player', 'windup', 'low-rise-windup-p1-1366x768-ru.png');
  await celShot(page, 'player', 'active', 'low-rise-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-contacts'), 'the clean hit resolves the contact').toContain('0');
  await celShot(page, 'player', 'recovery', 'low-rise-recovery-p1-1366x768-ru.png');
  // Release Down during the recovery: the committed move finishes and the stance rises after it.
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the clean hit takes exactly the heavy damage').toBe(hp0 - 14);
  expect(await attr(page, 'player-idle-cel'), 'with Down released the stance leaves the crouch').not.toBe('');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'low-rise-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the plain standing Heavy keeps the double palm and the held crouch hands the press to the rise', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  // The plain neutral standing Heavy press starts the standing double palm.
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'grandmaDoublePalm');
  await actionClears(page, 'player');
  // The push and the small advance moved the pair apart; let the dummy settle
  // and step back inside the short rise reach before the crouched press.
  await page.clock.runFor(600);
  await walkTo(page, 'KeyD', 140);
  // The same button under the held Down starts the rise instead, one execution
  // while the button stays held.
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyK');
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await page.clock.runFor(700);
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the held button scores exactly the one heavy damage').toBe(hp0 - 14);
  // Release the crouch, then the plain Heavy answers with the double palm again.
  await page.keyboard.up('KeyK');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(200);
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'grandmaDoublePalm');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('the standing dummy guard holds the mid rise and a far press whiffs', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await celShot(page, 'player', 'active', 'low-rise-guard-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the standing guard holds the mid rise without health damage').toBe(hp0);
  await page.keyboard.up('KeyS');

  await setDummy(page, 'idle');
  await page.clock.runFor(600);
  // Retreat beyond the short rise reach before the whiff press.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the rise reach').toBeGreaterThan(280);
  const farHp = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await celShot(page, 'player', 'active', 'low-rise-whiff-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.keyboard.up('KeyS');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'low-rise-whiff-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the remapped Heavy key starts the rise and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' }, ['KeyO']);
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await tapHeavy(page, 'KeyK');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await tapHeavy(page, 'KeyO');
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the remapped press lands the same rise').toBe(hp0 - 14);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the emulated pad Down + Heavy starts the same rise on the shared route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connectPad(page);
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await wakePad(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await padRise(page);
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad press lands the same single contact').toBe(hp0 - 14);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, false); });
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the rise exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await page.keyboard.down('KeyS');
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(200 - 14);
  await page.keyboard.up('KeyS');

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 140);
  await page.keyboard.down('KeyS');
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the rise exactly once').toBe(200 - 14);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the stand move list names the rise with its Heavy command and the viewer mirrors both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const riseRow = guide.locator('.guide-item').filter({ hasText: 'Кто последний?' });
  await expect(riseRow).toHaveCount(1);
  await expect(riseRow).toContainText('K');
  await page.keyboard.press('Escape');
  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();

  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaLowRise`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', /^grandma:grandmaLowRise/);
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer lists the rise scene').toContain('grandmaLowRise');
  // Scrub to the contact cel: the range input pauses the playback and redraws that exact frame.
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  // The range value is the scene step; four steps past the pinned windup edge
  // sit inside the active contact window.
  const contactStep = Math.round(0.12 / (1 / 120)) + 4;
  await page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'grandmaLowRise-1');
  const scrubbed = Number(await frame.getAttribute('data-step'));
  expect(scrubbed, 'the scrub sits inside the active contact window').toBeGreaterThanOrEqual(Math.round(0.12 / (1 / 120)));
  expect(scrubbed, 'the scrub stays inside the active contact window').toBeLessThan(Math.round((0.12 + 0.09) / (1 / 120)));
  await frame.screenshot({ path: path.join(shots(), 'low-rise-viewer-contact-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaLowRise&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-scene', /^grandma:grandmaLowRise/);
  await expect(mirrored).toHaveAttribute('data-sprite', /grandmaLowRise/);
  await mirrored.screenshot({ path: path.join(shots(), 'low-rise-viewer-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Practice touch holds Down and taps Heavy as real fingers and starts the rise', async ({ page }, info) => {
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
  const heavyButton = control('heavy');
  await expect(heavyButton).toBeVisible();
  const box = await heavyButton.boundingBox();
  expect(box, 'the heavy button has a box').not.toBeNull();
  expect(box!.width, 'the heavy button width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'the heavy button height').toBeGreaterThanOrEqual(40);
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input="heavy"]'), {
    x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
  }), 'the heavy button is reachable').toBe(true);
  // Walk into the rise reach with the held right-direction touch button.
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
  expect(await gap(page), 'the touch walk stops inside the rise reach').toBeLessThan(160);
  const downPoint = await center('down', 2);
  const heavyPoint = await center('heavy', 3);
  const hp0 = await hpNow(page, 'worker');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint, heavyPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [downPoint] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch press lands the same single contact').toBe(hp0 - 14);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'low-rise-touch-p1-360x800-ru.png') });
  expect(errors).toEqual([]);
});

test('crouched palms keep the planted boots and hem through windup, strike and return, but kicks lift a foot', async ({ page }) => {
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(190);
  // Fixed camera, outside contact range. Compare the rendered coat and shoes to
  // the actual crouch on this raster, independent of browser image decoding.
  const sample = () => arena(page).evaluate((c: HTMLCanvasElement) => {
    const scale = c.width / 1600;
    const read = (height: number, h: number) => {
      const pixels = c.getContext('2d')!.getImageData((Number(c.dataset.playerX) - 125) * scale,
        (820 - height) * scale, 250 * scale, h * scale).data;
      return pixels.reduce((hash, v) => Math.imul(hash ^ v, 16777619), 2166136261);
    };
    return { floor: read(66, 68), upper: read(350, 190) };
  });
  const crouch = await sample();
  for (const [key, move] of [['KeyK', 'grandmaLowRise'], ['KeyJ', 'grandmaLowPalm']] as const) {
    await page.keyboard.press(key);
    for (const phase of ['windup', 'active', 'settle', 'recovery']) {
      for (let i = 0; i < 20 && await attr(page, 'player-cel') !== phase; i++) await page.clock.runFor(16);
      expect(await attr(page, 'player-action')).toBe(move);
      expect(await attr(page, 'player-cel')).toBe(phase);
      const frame = await sample();
      expect(frame.floor, `${move} ${phase}`).toBe(crouch.floor);
      expect(frame.upper).not.toBe(crouch.upper);
    }
    await actionClears(page, 'player');
    await page.clock.runFor(160);
    expect(await sample()).toEqual(crouch);
  }
  await page.keyboard.press('KeyN');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action')).toBe('grandmaLowNudge');
  expect((await sample()).floor).not.toBe(crouch.floor);
  await page.keyboard.up('KeyS');
});

test('the viewer keeps the low palm and face as visible on contact as on a miss, from either side', async ({ page }) => {
  test.setTimeout(120_000);
  const reference: number[] = [];
  for (const outcome of ['whiff', 'hit', 'block']) {
    await page.goto(`${origin}/animations.html?char=grandma&id=grandmaLowRise&out=${outcome}&zoom=1&t=0.133`);
    const frame = page.locator('#viewer-canvas');
    await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await expect(frame).toHaveAttribute('data-sprite', 'grandmaLowRise-1');
    await expect(frame).toHaveAttribute('data-target-hp', outcome === 'hit' ? '186' : '200');
    if (!await page.locator('#viewer-side').isVisible()) await page.locator('#viewer-settings summary').click();
    for (const side of [1, -1]) {
      if (side === -1) await page.locator('#viewer-side').click();
      await expect(frame).toHaveAttribute('data-side', String(side));
      const pixels = await frame.evaluate((element, origin) => {
        const c = element as HTMLCanvasElement;
        const ctx = c.getContext('2d')!;
        // The same eye and palm landmarks relative to the viewer's stationary root.
        return [[45, 529], [86, 556], [96, 553], [106, 551]].map(([dx, y]) => {
          const x = c.dataset.side === '1' ? origin + dx! : c.width - 1 - origin - dx!;
          const rgba = ctx.getImageData(x - 2, y! - 2, 5, 5).data;
          return rgba.reduce((sum, v, i) => sum + (i % 4 === 0 ? v : 0), 0) / 25;
        });
      }, outcome === 'whiff' ? 215 : 600);
      if (!reference.length) reference.push(...pixels);
      // A contact flash changes the light slightly. The Boxer's thigh instead
      // of the open palm changes these samples by more than sixty levels.
      pixels.forEach((v, i) => expect(Math.abs(v - reference[i]!), outcome).toBeLessThan(32));
    }
  }
});
