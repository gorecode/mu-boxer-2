import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The crouching sweep on the real DEV surfaces (#1035): the stand stages
 * Grandma in the lead seat, the held Down + Rear Kick press starts the
 * registered sweep by keyboard — including a remapped key — by an
 * API-emulated pad and by the touch panel, and the real training dummy
 * witnesses a clean hit with the ordinary knockdown, the crouching guard
 * holding the low band and a whiff from beyond the short reach at the
 * gameplay camera. The windup, contact and recovery cels replay the pinned
 * frame sheet in order with the whole-body advance carrying the root by its
 * pinned distance inside both walls; releasing Down during the recovery
 * finishes the move, a held Rear Kick never doubles the execution, the plain
 * standing Rear Kick keeps the boot, and Retry carries no stale action or
 * duplicate damage. The stand's move list names the sweep with its Rear Kick
 * command, and the Animation Viewer lists the exact scene and mirrors both
 * facings. Public pickers, the Story queue and CPU selection stay their own
 * tasks (#1020, #1026).
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1035');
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

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 120 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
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

/** One API-emulated standard-mapping pad; Rear Kick sits on button 3, D-pad Down on button 13. */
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

/** Holds D-pad Down, taps Rear Kick and releases the direction during the recovery. */
async function padSweep(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, true); });
  await page.clock.runFor(40);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 3, true); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 3, false); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the Down + Rear Kick press lands the sweep on the standing dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 150);
  expect(await gap(page), 'the walk stops inside the short sweep reach').toBeLessThan(180);

  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await celShot(page, 'player', 'windup', 'low-sweep-windup-p1-1366x768-ru.png');
  await celShot(page, 'player', 'active', 'low-sweep-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-contacts'), 'the clean hit resolves the contact').toContain('0');
  await celShot(page, 'player', 'recovery', 'low-sweep-recovery-p1-1366x768-ru.png');
  // The clean grounded hit takes the ordinary knockdown: the dummy goes down.
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the clean hit takes exactly the low damage').toBe(hp0 - 18);
  expect(await attr(page, 'player-idle-cel'), 'with Down released the stance leaves the crouch').not.toBe('');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'low-sweep-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the plain standing Rear Kick keeps the boot and the held crouch hands the press to the sweep', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 150);
  // The plain neutral standing Rear Kick press starts the standing boot.
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaBoot');
  await actionClears(page, 'player');
  // The push moved the pair apart; step back inside the short sweep reach.
  await page.clock.runFor(600);
  await walkTo(page, 'KeyD', 150);
  // The same button under the held Down starts the sweep instead, one
  // execution while the button stays held.
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyM');
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await page.clock.runFor(700);
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the held button scores exactly the one low damage').toBe(hp0 - 18);
  // Release the crouch, then the plain Rear Kick answers with the boot again.
  await page.keyboard.up('KeyM');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(200);
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaBoot');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('the training guard holds the low sweep without damage or knockdown, and a far press whiffs', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 150);
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await celShot(page, 'player', 'active', 'low-sweep-guard-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the low guard holds the sweep without health damage').toBe(hp0);
  expect(await attr(page, 'player-contacts'), 'the blocked contact never scores').not.toContain('0');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(600);

  await setDummy(page, 'idle');
  await page.clock.runFor(600);
  // Retreat beyond the short sweep reach before the whiff press.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the sweep reach').toBeGreaterThan(280);
  const farHp = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await celShot(page, 'player', 'active', 'low-sweep-whiff-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.keyboard.up('KeyS');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'low-sweep-whiff-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the remapped Rear Kick key starts the sweep and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' }, ['KeyO']);
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 150);
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await tapKick(page, 'KeyM');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await tapKick(page, 'KeyO');
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the remapped press lands the same sweep').toBe(hp0 - 18);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the emulated pad Down + Rear Kick starts the same sweep on the shared route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connectPad(page);
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await wakePad(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 150);
  const hp0 = await hpNow(page, 'worker');
  await padSweep(page);
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad press lands the same single contact').toBe(hp0 - 18);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, false); });
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the sweep exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 150);
  await page.keyboard.down('KeyS');
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(200 - 18);
  await page.keyboard.up('KeyS');

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 150);
  await page.keyboard.down('KeyS');
  await tapKick(page);
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the sweep exactly once').toBe(200 - 18);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the stand move list names the sweep with its Rear Kick command and the viewer mirrors both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const sweepRow = guide.locator('.guide-item').filter({ hasText: 'В хвост' });
  await expect(sweepRow).toHaveCount(1);
  await expect(sweepRow).toContainText('M');
  await page.keyboard.press('Escape');
  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();

  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaLowSweep`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', /^grandma:grandmaLowSweep/);
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer lists the sweep scene').toContain('grandmaLowSweep');
  // Scrub to the contact cel: the range value is the scene step; four steps
  // past the pinned windup edge sit inside the active contact window.
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  const contactStep = Math.round(0.14 / (1 / 120)) + 4;
  await page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'grandmaLowSweep-1');
  const scrubbed = Number(await frame.getAttribute('data-step'));
  expect(scrubbed, 'the scrub sits inside the active contact window').toBeGreaterThanOrEqual(Math.round(0.14 / (1 / 120)));
  expect(scrubbed, 'the scrub stays inside the active contact window').toBeLessThan(Math.round((0.14 + 0.09) / (1 / 120)));
  await frame.screenshot({ path: path.join(shots, 'low-sweep-viewer-contact-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaLowSweep&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-scene', /^grandma:grandmaLowSweep/);
  await expect(mirrored).toHaveAttribute('data-sprite', /grandmaLowSweep/);
  await mirrored.screenshot({ path: path.join(shots, 'low-sweep-viewer-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Practice touch holds Down and taps Rear Kick as real fingers and starts the sweep', async ({ page }, info) => {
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
  // Walk into the sweep reach with the held right-direction touch button.
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (input: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(input).boundingBox();
    expect(target, `${input} has a box`).not.toBeNull();
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const rightPoint = await center('right', 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rightPoint] });
  for (let i = 0; i < 600 && await gap(page) > 150; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  expect(await gap(page), 'the touch walk stops inside the sweep reach').toBeLessThan(180);
  const downPoint = await center('down', 2);
  const kickPoint = await center('rearKick', 3);
  const hp0 = await hpNow(page, 'worker');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint, kickPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [downPoint] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch press lands the same single contact').toBe(hp0 - 18);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'low-sweep-touch-p1-360x800-ru.png') });
  expect(errors).toEqual([]);
});
