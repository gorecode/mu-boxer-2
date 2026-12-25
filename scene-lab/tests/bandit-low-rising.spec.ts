import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The crouching rising heavy «Снизу вверх» (#1057) on the real DEV surfaces:
 * the stand stages Bandit in the lead seat and the held Down + Heavy press
 * starts the registered `banditLowRising` clip by keyboard — including a
 * remapped Heavy key — by an API-emulated pad and by the touch panel. The
 * real training dummy witnesses a clean hit for −14, the standing guard
 * holding the single mid contact, a far whiff and a usable recovery at the
 * gameplay camera; the cel clock replays crouch → low-hand-load → low-rising
 * → the recoil → low-hand-load → crouch, releasing Down during recovery
 * finishes the committed clip, a held Heavy never doubles the execution, the
 * neutral standing Heavy keeps its own downward route, and the crouch route
 * never moves the standing Light side selector. The stand move list names the
 * rising heavy with its Down + Heavy command, the Animation Viewer stages the
 * scene and mirrors both facings, and the second seat mirrors the kit to face
 * left. Public pickers, the Story queue and the named CPU policy stay their
 * own tasks (#1042, #1050).
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1057');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, keys: { light?: string[]; heavy?: string[] } = {}): Promise<void> =>
  page.addInitScript(({ light, heavy }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: false },
      controls: { keyboard: { p1: { light, heavy } } },
    }));
  }, { light: keys.light ?? ['KeyJ'], heavy: keys.heavy ?? ['KeyK'] }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, keys: { light?: string[]; heavy?: string[] } = {}): Promise<void> {
  await settings(page, keys);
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

async function tapKey(page: Page, code: string): Promise<void> {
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
  for (let i = 0; i < 200 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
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

/** One API-emulated standard-mapping pad; D-pad Down sits on button 13, Heavy on button 2. */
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

/** Holds D-pad Down, presses Heavy and releases the button during the clip. */
async function padDownHeavy(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, true); });
  await page.clock.runFor(40);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, true); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, false); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the held Down + Heavy press lands the rising heavy on the idle dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'bandit');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await walkTo(page, 'KeyD', 140);
  expect(await gap(page), 'the walk stops inside the rising heavy reach').toBeLessThanOrEqual(150);

  const hp0 = await hpNow(page, 'worker');
  const rootX = Number(await attr(page, 'player-x'));
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  expect(await attr(page, 'player-pose'), 'the held Down enters the declared crouch pose').toBe('6');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'bandit-low-rising-crouch-entry-p1-1366x768-ru.png') });
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'banditLowRising');
  await celShot(page, 'player', 'windup', 'bandit-low-rising-windup-p1-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'the windup draws the low-hand-load preparation cel').toBe('1');
  await celShot(page, 'player', 'active', 'bandit-low-rising-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-pose'), 'the contact draws the raised low-rising cel').toBe('2');
  expect(await attr(page, 'player-contacts'), 'the clean hit resolves the contact').toContain('0');
  expect(Number(await attr(page, 'player-x')), 'the rising heavy keeps the planted root').toBe(rootX);
  await celShot(page, 'player', 'recovery', 'bandit-low-rising-recovery-p1-1366x768-ru.png');
  // Release Down during the recovery: the committed clip finishes and the stance rises after it.
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the clean hit takes exactly the heavy damage').toBe(hp0 - 14);
  await page.clock.runFor(40);
  expect(['0', '1'], 'with Down released the stance returns to an idle cel').toContain(await attr(page, 'player-pose'));
  expect(Number(await attr(page, 'player-x')), 'the whole clip keeps the root fixed').toBe(rootX);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'bandit-low-rising-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('a held Down through the clip returns to the crouch and a held Heavy never repeats', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await page.keyboard.down('KeyK');
  await actionBecomes(page, 'player', 'banditLowRising');
  // Keep both buttons held well past the 0.52 s clip: no second execution follows.
  await page.clock.runFor(1100);
  expect(await attr(page, 'player-action'), 'a held Heavy across the recovery never starts a second rising heavy').toBe('');
  expect(await hpNow(page, 'worker'), 'the held buttons score exactly one heavy hit').toBe(hp0 - 14);
  expect(await attr(page, 'player-pose'), 'the held Down returns the finished clip to the crouch pose').toBe('6');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'bandit-low-rising-held-crouch-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyK');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1'], 'releasing Down after the clip returns to the idle stance').toContain(await attr(page, 'player-pose'));
  expect(errors).toEqual([]);
});

test('the neutral standing Heavy keeps its downward route before the crouching rising heavy', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  // Neutral Heavy without Down still starts the standing downward heavy.
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'banditHeavyDrop');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the neutral Heavy lands the downward heavy first').toBe(hp0 - 14);
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  // Down + Heavy now starts the crouching rising heavy and lands its own heavy contact.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'banditLowRising');
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the Down + Heavy press lands the rising heavy for the second heavy contact').toBe(hp0 - 28);
  expect(errors).toEqual([]);
});

test('the standing guard holds the mid rising heavy and a far press whiffs with a usable recovery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'banditLowRising');
  await celShot(page, 'player', 'active', 'bandit-low-rising-guard-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the standing guard holds the mid rising heavy without health damage').toBe(hp0);
  await page.keyboard.up('KeyS');

  await setDummy(page, 'idle');
  await page.clock.runFor(400);
  // Retreat beyond the 195 px catalog reach before the whiff press.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 320; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the rising heavy reach').toBeGreaterThan(300);
  const farHp = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'banditLowRising');
  await celShot(page, 'player', 'active', 'bandit-low-rising-whiff-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.keyboard.up('KeyS');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'bandit-low-rising-whiff-arena-p1-1366x768-ru.png') });
  // The recovery is usable: walking back in and pressing again lands the single heavy contact.
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await page.keyboard.down('KeyS');
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'banditLowRising');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the recovered rising heavy lands its own single contact').toBe(farHp - 14);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the remapped Heavy key starts the rising heavy and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' }, { heavy: ['KeyL'] });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await tapKey(page, 'KeyK');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await tapKey(page, 'KeyL');
  await actionBecomes(page, 'player', 'banditLowRising');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the remapped Down + Heavy press lands the same single contact').toBe(hp0 - 14);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the emulated pad Down + Heavy starts the same rising heavy on the shared route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connectPad(page);
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await wakePad(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await padDownHeavy(page);
  await actionBecomes(page, 'player', 'banditLowRising');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad press lands the same single contact').toBe(hp0 - 14);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, false); });
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the rising heavy exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await page.keyboard.down('KeyS');
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'banditLowRising');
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
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'banditLowRising');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the rising heavy exactly once').toBe(200 - 14);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the second seat mirrors the approved right-facing kit to face left in the stand', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'bandit' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(arena(page), 'the second seat mirrors the right-facing kit to face left').toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'bandit-low-rising-idle-p2-mirrored-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the stand move list names the rising heavy and the Animation Viewer stages both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Снизу вверх' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('↓');
  await expect(row).toContainText('K');
  await page.keyboard.press('Escape');

  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();
  await page.goto(`${origin}/animations.html?char=bandit&id=banditLowRising&out=hit`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'bandit:banditLowRising:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer offers the rising heavy beside the standing kit and crouching straight').toEqual(expect.arrayContaining([
    'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow', 'idle', 'crouch',
  ]));
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  const contactStep = Math.round((0.12 + 0.045) / (1 / 120));
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'banditLowRising-2');
  const scrubbed = Number(await frame.getAttribute('data-step'));
  expect(scrubbed, 'the scrub sits inside the rising-heavy active window').toBeGreaterThanOrEqual(Math.round(0.12 * 120));
  expect(scrubbed, 'the scrub stays inside the rising-heavy active window').toBeLessThan(Math.round((0.12 + 0.09) * 120));
  await frame.screenshot({ path: path.join(shots, 'bandit-low-rising-viewer-hit-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=bandit&id=banditLowRising&out=whiff`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'bandit:banditLowRising:whiff');
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'banditLowRising-2');
  await frame.screenshot({ path: path.join(shots, 'bandit-low-rising-viewer-whiff-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=bandit&id=banditLowRising&out=hit&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirrored).toHaveAttribute('data-scene', 'bandit:banditLowRising:hit');
  await expect(mirrored).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirrored).toHaveAttribute('data-sprite', 'banditLowRising-2');
  await mirrored.screenshot({ path: path.join(shots, 'bandit-low-rising-viewer-hit-side-m1-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=bandit&id=banditLowRising&out=whiff&side=-1`);
  const mirroredWhiff = page.locator('#viewer-canvas');
  await expect(mirroredWhiff).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirroredWhiff).toHaveAttribute('data-scene', 'bandit:banditLowRising:whiff');
  await expect(mirroredWhiff).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirroredWhiff).toHaveAttribute('data-sprite', 'banditLowRising-2');
  await mirroredWhiff.screenshot({ path: path.join(shots, 'bandit-low-rising-viewer-whiff-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the touch panel holds Down and taps Heavy for the rising heavy', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('bandit');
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
  expect(box!.height, 'the heavy button height').toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input="heavy"]'), {
    x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
  }), 'the heavy button is reachable').toBe(true);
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
  expect(await gap(page), 'the touch walk stops inside the rising heavy reach').toBeLessThanOrEqual(150);
  const downPoint = await center('down', 2);
  const heavyPoint = await center('heavy', 3);
  const hp0 = await hpNow(page, 'worker');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint, heavyPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [downPoint] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'banditLowRising');
  await celShot(page, 'player', 'active', 'bandit-low-rising-touch-p1-360x800-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch press lands the same single contact').toBe(hp0 - 14);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(errors).toEqual([]);
});
