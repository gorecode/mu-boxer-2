import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Angelika's neutral standing Heavy route on the real DEV surfaces after the
 * Overhead Crack «Хлопок сверху» (#1185) took it over from the shoulder bump
 * «Мы закрыты!» (#1095): a remapped Heavy key, an API-emulated pad and the
 * touch panel start the registered `angelikaOverheadCrack` clip on the real
 * training dummy at the spacing its authored tip region reaches, Retry
 * relaunches without a stale action or duplicate damage, the stand move list
 * names «Хлопок сверху» with its Heavy command and no longer names the bump,
 * and the English HUD names OVERHEAD CRACK. The shoulder bump keeps its own
 * surfaces: the mirrored second seat stages it and the Animation Viewer plays
 * hit, whiff and both facings on the approved cels. The crack's own keyboard,
 * viewport, Versus and named-CPU evidence lives in
 * `tests/angelika-overhead-crack.spec.ts`; the named CPU proof of the bump
 * stays #1091 and public release #1090.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1095');
const crackShots = path.resolve(process.cwd(), '../docs/verification/issue-1185');
/** The spacing the authored tip region reaches: inside the 387..623 wu band and clear of the palm reach. */
const CRACK_GAP = 490;
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, keys: { light?: string[]; heavy?: string[]; leadKick?: string[]; locale?: 'ru' | 'en' } = {}): Promise<void> =>
  page.addInitScript(({ light, heavy, leadKick, locale }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: false },
      controls: { keyboard: { p1: { light, heavy, leadKick } } },
    }));
  }, {
    light: keys.light ?? ['KeyJ'], heavy: keys.heavy ?? ['KeyK'], leadKick: keys.leadKick ?? ['KeyN'], locale: keys.locale ?? 'ru',
  }).then(() => undefined);

async function load(
  page: Page,
  lineup: { p1?: string; p2?: string } = {},
  keys: { light?: string[]; heavy?: string[]; leadKick?: string[]; locale?: 'ru' | 'en' } = {},
): Promise<void> {
  await settings(page, keys);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(keys.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 15_000 });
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

/** Walks in either direction until the gap sits at the spacing the crack's tip region reaches. */
async function positionAt(page: Page, target: number, tolerance = 25): Promise<number> {
  for (let i = 0; i < 200; i++) {
    const g = await gap(page);
    if (Math.abs(g - target) <= tolerance) break;
    const key = g > target ? 'KeyD' : 'KeyA';
    await page.keyboard.down(key);
    await page.clock.runFor(24);
    await page.keyboard.up(key);
    await page.clock.runFor(40);
  }
  await page.clock.runFor(120);
  const settled = await gap(page);
  expect(Math.abs(settled - target), `positionAt(${target}) settled at ${settled.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 25);
  return settled;
}

async function tapKey(page: Page, code: string): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(30);
  await page.keyboard.up(code);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(20);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 240 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string, dir: string = shots): Promise<void> {
  for (let i = 0; i < 160; i++) {
    if (await attr(page, `${seat}-cel`) === phase) {
      await page.locator('.arena-shell').screenshot({ path: path.join(dir, name) });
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

/** One API-emulated standard-mapping pad; Heavy sits on button 2. */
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

async function wakePad(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3 && !(await page.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, true); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, false); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  expect(await page.locator('#gamepad-state').innerText(), 'the emulated pad is chosen by the reader').toContain('ГОТОВ');
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
}

async function padButton(page: Page, index: number): Promise<void> {
  await page.evaluate(index => { (window as unknown as PadsWindow).__pads.setButton(0, index, true); }, index);
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(index => { (window as unknown as PadsWindow).__pads.setButton(0, index, false); }, index);
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
  mkdirSync(crackShots, { recursive: true });
});

test('the remapped Heavy key starts the Overhead Crack and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { heavy: ['KeyI'] });
  await launch(page);
  await setDummy(page, 'idle');
  await positionAt(page, CRACK_GAP);
  const hp0 = await hpNow(page, 'worker');
  await tapKey(page, 'KeyK');
  await page.clock.runFor(160);
  expect(await attr(page, 'player-action'), 'the old Heavy binding answers nothing after the remap').toBe('');
  await tapKey(page, 'KeyI');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the remapped Heavy press lands the crack').toBe(hp0 - 14);
  expect(errors).toEqual([]);
});

test('the emulated pad Heavy starts the Overhead Crack on the shared route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connectPad(page);
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await wakePad(page);
  await setDummy(page, 'idle');
  await positionAt(page, CRACK_GAP);
  const hp0 = await hpNow(page, 'worker');
  await padButton(page, 2);
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad Heavy press lands the crack').toBe(hp0 - 14);
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the Overhead Crack exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await positionAt(page, CRACK_GAP);
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(200 - 14);

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await positionAt(page, CRACK_GAP);
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the crack exactly once').toBe(200 - 14);
  expect(errors).toEqual([]);
});

test('the stand move list names the Overhead Crack with its Heavy command and no longer names the bump', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and guide routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const heavyRow = guide.locator('.guide-item').filter({ hasText: 'Хлопок сверху' });
  await expect(heavyRow).toHaveCount(1);
  await expect(heavyRow).toContainText('K');
  await expect(guide.locator('.guide-item').filter({ hasText: 'Мы закрыты' }), 'the shoulder bump keeps no human Heavy row').toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the mirrored second seat and Animation Viewer stage the shoulder bump in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'boxer', p2: 'angelika' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(arena(page), 'the second seat mirrors the right-facing kit to face left').toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'angelika-shoulder-bump-idle-p2-mirrored-1366x768-ru.png') });

  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();
  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaShoulderBump&out=hit`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaShoulderBump:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer offers the standing Heavy shoulder bump beside the base states').toEqual(expect.arrayContaining([
    'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaOverheadCrack', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko',
  ]));
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  // Contact midpoint: 0.14 s windup + half of the 0.10 s active window.
  const contactStep = Math.round((0.14 + 0.05) / (1 / 120));
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaShoulderBump-2');
  const scrubbed = Number(await frame.getAttribute('data-step'));
  expect(scrubbed, 'the scrub sits inside the shoulder-bump active window').toBeGreaterThanOrEqual(Math.round(0.14 / (1 / 120)));
  expect(scrubbed, 'the scrub stays inside the shoulder-bump active window').toBeLessThan(Math.round((0.14 + 0.10) / (1 / 120)));
  await frame.screenshot({ path: path.join(shots, 'angelika-shoulder-bump-viewer-hit-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaShoulderBump&out=whiff`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaShoulderBump:whiff');
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaShoulderBump-2');
  await frame.screenshot({ path: path.join(shots, 'angelika-shoulder-bump-viewer-whiff-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaShoulderBump&out=hit&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirrored).toHaveAttribute('data-scene', 'angelika:angelikaShoulderBump:hit');
  await expect(mirrored).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirrored).toHaveAttribute('data-sprite', 'angelikaShoulderBump-2');
  await mirrored.screenshot({ path: path.join(shots, 'angelika-shoulder-bump-viewer-hit-side-m1-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaShoulderBump&out=whiff&side=-1`);
  const mirroredWhiff = page.locator('#viewer-canvas');
  await expect(mirroredWhiff).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirroredWhiff).toHaveAttribute('data-scene', 'angelika:angelikaShoulderBump:whiff');
  await expect(mirroredWhiff).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirroredWhiff).toHaveAttribute('data-sprite', 'angelikaShoulderBump-2');
  await mirroredWhiff.screenshot({ path: path.join(shots, 'angelika-shoulder-bump-viewer-whiff-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the DEV touch panel taps Heavy for the Overhead Crack', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  // The gate decodes the whole sprite manifest; a busy host can exceed the default five seconds.
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 30_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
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
  // Real fingers walk to the spacing the authored tip region reaches, in either direction.
  for (let i = 0; i < 120; i++) {
    const g = await gap(page);
    if (Math.abs(g - CRACK_GAP) <= 25) break;
    const point = await center(g > CRACK_GAP ? 'right' : 'left', 1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(40);
  }
  await page.clock.runFor(200);
  expect(Math.abs(await gap(page) - CRACK_GAP), 'the touch walk stops inside the crack band').toBeLessThanOrEqual(50);
  const hp0 = await hpNow(page, 'worker');
  const heavyPoint = await center('heavy', 2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [heavyPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await celShot(page, 'player', 'active', 'angelika-overhead-crack-touch-p1-360x800-ru.png', crackShots);
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch Heavy tap lands the single heavy contact').toBe(hp0 - 14);
  expect(errors).toEqual([]);
});

test('the English HUD names the Overhead Crack and keeps the active contact framed', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
  await launch(page);
  await setDummy(page, 'idle');
  await positionAt(page, CRACK_GAP);
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await expect(page.locator('#player-technique')).toContainText('OVERHEAD CRACK');
  for (let i = 0; i < 120 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
  expect(await attr(page, 'player-pose'), 'the English active contact draws pose 2').toBe('2');
  await page.screenshot({ path: path.join(crackShots, 'angelika-overhead-crack-contact-1366x768-en.png') });
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});
