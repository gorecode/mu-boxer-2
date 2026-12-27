import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Angelika's crouching Lead Kick «Ноги убери» (#1100) on the real DEV
 * surfaces: the stand stages Angelika in either seat and the held Down + Lead
 * Kick press starts the registered `angelikaCrouchSlipNudge` clip by keyboard
 * — including a remapped Lead Kick key — by an API-emulated pad and by the
 * touch panel. The real training dummy witnesses a clean low hit for −9, the
 * low guard holds it while the standing guard does not (unit contract), a far
 * whiff leaves a usable recovery at the gameplay camera, and the crouching
 * clip stays distinct from the neutral standing toe nudge and the swept
 * knockdown. The cel clock replays low-kick-load, crouch-slip-nudge, the
 * contact hold, low-kick-load return and crouch. Retry carries no stale action
 * or duplicate damage, the stand move list names «Ноги убери» with its Down +
 * Lead Kick command and the Animation Viewer stages hit, whiff and both
 * facings. The named `angelika` CPU policy stays #1091 and the public release
 * stays #1090.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1100');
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
  }, { light: keys.light ?? ['KeyJ'], heavy: keys.heavy ?? ['KeyK'], leadKick: keys.leadKick ?? ['KeyN'], locale: keys.locale ?? 'ru' }).then(() => undefined);

async function load(
  page: Page,
  lineup: { p1?: string; p2?: string } = {},
  keys: { light?: string[]; heavy?: string[]; leadKick?: string[]; locale?: 'ru' | 'en' } = {},
): Promise<void> {
  await settings(page, keys);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(keys.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 30_000 });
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

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string): Promise<void> {
  for (let i = 0; i < 160; i++) {
    if (await attr(page, `${seat}-cel`) === phase) {
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(6);
  }
  throw new Error(`the ${phase} cel never showed for the shot ${name}`);
}

async function dragDownKick(page: Page, kick = 'KeyN'): Promise<void> {
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await page.keyboard.down(kick);
  await page.clock.runFor(30);
  await page.keyboard.up(kick);
}

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
  };
}

/** One API-emulated standard-mapping pad; Lead Kick sits on button 1 and Down on button 13. */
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
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 1, true); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 1, false); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  expect(await page.locator('#gamepad-state').innerText(), 'the emulated pad is chosen by the reader').toContain('ГОТОВ');
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
}

async function padDownKick(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, true); });
  await page.clock.runFor(40);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 1, true); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 1, false); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

test.beforeAll(() => {
});

test('the held Down + Lead Kick press lands the crouching slipper nudge on the idle dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'angelika');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await walkTo(page, 'KeyD', 140);
  expect(await gap(page), 'the walk stops inside the crouching slipper nudge reach').toBeLessThanOrEqual(141);

  const hp0 = await hpNow(page, 'worker');
  const rootX = Number(await attr(page, 'player-x'));
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  expect(await attr(page, 'player-pose'), 'the held Down enters the declared crouch pose').toBe('6');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-crouch-entry-p1-1366x768-ru.png') });
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await celShot(page, 'player', 'windup', 'angelika-crouch-slip-nudge-windup-p1-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'the windup draws the low-kick-load preparation cel').toBe('1');
  await celShot(page, 'player', 'active', 'angelika-crouch-slip-nudge-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-pose'), 'the contact draws the crouch-slip-nudge cel').toBe('2');
  expect(await attr(page, 'player-contacts'), 'the clean hit resolves the one low contact').toContain('0');
  expect(Number(await attr(page, 'player-x')), 'the crouching nudge keeps the anchored root').toBe(rootX);
  await celShot(page, 'player', 'recovery', 'angelika-crouch-slip-nudge-recovery-p1-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'the recovery starts on the low-kick-load return cel').toBe('1');
  // Release Down during the recovery: the committed clip finishes and the stance rises after it.
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the clean hit takes exactly the light damage').toBe(hp0 - 9);
  await page.clock.runFor(40);
  expect(['0', '1'], 'with Down released the stance returns to an idle cel').toContain(await attr(page, 'player-pose'));
  expect(Number(await attr(page, 'player-x')), 'the whole clip keeps the root fixed').toBe(rootX);
  expect(Number(await attr(page, 'worker-y')), 'the low nudge keeps the target grounded, never knocked down').toBe(0);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('a held Down through the clip returns to the crouch and a held Lead Kick never repeats', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await page.keyboard.down('KeyN');
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  // Keep both buttons held well past the 0.42 s clip: no second execution follows.
  await page.clock.runFor(960);
  expect(await attr(page, 'player-action'), 'a held Lead Kick across the recovery never starts a second slipper nudge').toBe('');
  expect(await hpNow(page, 'worker'), 'the held buttons score exactly one light hit').toBe(hp0 - 9);
  expect(await attr(page, 'player-pose'), 'the held Down returns the finished clip to the crouch pose').toBe('6');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-held-crouch-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyN');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1'], 'releasing Down after the clip returns to the idle stance').toContain(await attr(page, 'player-pose'));
  expect(errors).toEqual([]);
});

test('releasing Down before the command stands apart from the crouching nudge and the guard refuses it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);

  // The plain neutral Lead Kick keeps the approved standing toe nudge (#1096),
  // distinct from the held-crouch slipper nudge route.
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'angelikaToeNudge');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-action'), 'the standing toe nudge returns to idle').toBe('');

  // Releasing Down before the press returns to standing: the neutral press
  // takes the standing toe nudge again, never the crouching slipper nudge.
  const hpAfterStanding = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await page.keyboard.up('KeyS');
  await page.clock.runFor(60);
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'angelikaToeNudge');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-pose'), 'the released Down leaves standing after the neutral press').not.toBe('6');
  expect(await hpNow(page, 'worker'), 'the neutral press scores the standing toe nudge only').toBe(hpAfterStanding - 9);
  await page.clock.runFor(300);
  await walkTo(page, 'KeyD', 140);

  // Holding the guard with Down refuses Lead Kick before any action or buffer.
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyL');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyN');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the held low guard refuses the Lead Kick press').toBe('');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-guard-refused-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker'), 'the refused guard press scores nothing').toBe(hpAfterStanding - 9);

  // Releasing Down after startup keeps the committed crouching clip through
  // its low contact and recovery.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await page.keyboard.up('KeyS');
  for (let i = 0; i < 60 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
  expect(await attr(page, 'player-cel'), 'the committed clip reaches its active contact').toBe('active');
  expect(await attr(page, 'player-pose'), 'the low contact cel stays drawn after Down releases').toBe('2');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-down-released-startup-p1-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the committed clip still lands its one low hit').toBe(hpAfterStanding - 18);
  await page.clock.runFor(80);
  expect(['0', '1'], 'with Down already released the stance returns to idle after the clip').toContain(await attr(page, 'player-pose'));
  expect(errors).toEqual([]);
});

test('the training low guard holds the low slipper nudge and a far press whiffs with a usable recovery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await celShot(page, 'player', 'active', 'angelika-crouch-slip-nudge-low-block-p1-1366x768-ru.png');
  expect(await hpNow(page, 'worker'), 'the training guard reads the low line and holds the slipper nudge without health damage').toBe(hp0);
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');

  await setDummy(page, 'idle');
  await page.clock.runFor(400);
  // Retreat beyond the measured short slipper reach before the whiff press.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the crouching slipper nudge reach').toBeGreaterThanOrEqual(290);
  const farHp = await hpNow(page, 'worker');
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await celShot(page, 'player', 'active', 'angelika-crouch-slip-nudge-whiff-p1-1366x768-ru.png');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-whiff-arena-p1-1366x768-ru.png') });
  // The recovery is usable: walking back in and pressing again lands the single low contact.
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the recovered crouching nudge lands its own single contact').toBe(farHp - 9);
  expect(errors).toEqual([]);
});

test('the remapped Lead Kick key starts the crouching slipper nudge and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { leadKick: ['KeyO'] });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await dragDownKick(page, 'KeyN');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await dragDownKick(page, 'KeyO');
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the remapped Down + Lead Kick press lands the same single contact').toBe(hp0 - 9);
  expect(errors).toEqual([]);
});

test('the emulated pad Down + Lead Kick starts the crouching slipper nudge on the shared route', async ({ page }, info) => {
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
  await padDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad press lands the same single contact').toBe(hp0 - 9);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, false); });
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the crouching slipper nudge exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(200 - 9);
  await page.keyboard.up('KeyS');

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 140);
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the crouching slipper nudge exactly once').toBe(200 - 9);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the second seat mirrors the approved right-facing kit and the viewer stages both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'angelika' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(arena(page), 'the second seat mirrors the right-facing kit to face left').toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-idle-p2-mirrored-1366x768-ru.png') });

  const frame = page.locator('#viewer-canvas');
  await page.clock.resume();
  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchSlipNudge&out=hit`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaCrouchSlipNudge:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer offers the crouching slipper nudge beside the base states').toEqual(expect.arrayContaining([
    'angelikaCrouchSlipNudge', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko',
  ]));
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  // Contact midpoint: 0.07 s windup + half of the 0.07 s active window.
  const contactStep = Math.round((0.07 + 0.035) / (1 / 120));
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaCrouchSlipNudge-2');
  await frame.screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-viewer-hit-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchSlipNudge&out=whiff`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaCrouchSlipNudge:whiff');
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaCrouchSlipNudge-2');
  await frame.screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-viewer-whiff-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchSlipNudge&out=hit&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirrored).toHaveAttribute('data-scene', 'angelika:angelikaCrouchSlipNudge:hit');
  await expect(mirrored).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirrored).toHaveAttribute('data-sprite', 'angelikaCrouchSlipNudge-2');
  await mirrored.screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-viewer-hit-side-m1-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchSlipNudge&out=whiff&side=-1`);
  const mirroredWhiff = page.locator('#viewer-canvas');
  await expect(mirroredWhiff).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirroredWhiff).toHaveAttribute('data-scene', 'angelika:angelikaCrouchSlipNudge:whiff');
  await expect(mirroredWhiff).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirroredWhiff).toHaveAttribute('data-sprite', 'angelikaCrouchSlipNudge-2');
  await mirroredWhiff.screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-viewer-whiff-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the stand move list names the crouching slipper nudge with its Down + Lead Kick command', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Ноги убери' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('↓');
  await expect(row).toContainText('N');
  expect(errors).toEqual([]);
});

test('the touch states hold Down and tap Lead Kick for the crouching slipper nudge', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 30_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-22T10:00:00Z'));
  await launch(page);
  await setDummy(page, 'idle');
  const control = (input: string) => page.locator(`.touch-controls [data-input="${input}"]`);
  const kickButton = control('leadKick');
  await expect(kickButton).toBeVisible();
  const box = await kickButton.boundingBox();
  expect(box, 'the lead-kick button has a box').not.toBeNull();
  expect(box!.width, 'the lead-kick button width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'the lead-kick button height').toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input="leadKick"]'), {
    x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
  }), 'the lead-kick button is reachable').toBe(true);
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
  expect(await gap(page), 'the touch walk stops inside the crouching slipper nudge reach').toBeLessThanOrEqual(141);
  const downPoint = await center('down', 2);
  const kickPoint = await center('leadKick', 3);
  const hp0 = await hpNow(page, 'worker');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint, kickPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [downPoint] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await celShot(page, 'player', 'active', 'angelika-crouch-slip-nudge-touch-p1-360x800-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch press lands the same single contact').toBe(hp0 - 9);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(errors).toEqual([]);
});

test('the crouching slipper nudge contact stays framed across the required RU viewports plus the EN HUD name', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const sizes = [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await dragDownKick(page);
    await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
    for (let i = 0; i < 90 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
    expect(await attr(page, 'player-cel'), `${width}x${height}: the active contact cel is live`).toBe('active');
    expect(await attr(page, 'player-pose'), `${width}x${height}: the contact cel draws pose 2`).toBe('2');
    const canvas = await arena(page).boundingBox();
    expect(canvas, `${width}x${height}: the arena canvas has a visible box`).not.toBeNull();
    expect(canvas!.width, `${width}x${height}: the arena canvas keeps a usable width`).toBeGreaterThan(200);
    expect(canvas!.height, `${width}x${height}: the arena canvas keeps a usable height`).toBeGreaterThan(100);
    await page.screenshot({ path: path.join(shots(), `angelika-crouch-slip-nudge-contact-${width}x${height}-ru.png`) });
    await actionClears(page, 'player');
    await page.keyboard.up('KeyS');
    await page.clock.runFor(120);
  }
  expect(errors).toEqual([]);
});

test('the English HUD names the crouching slipper nudge and keeps the active contact framed', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSlipNudge');
  await expect(page.locator('#player-technique')).toContainText('MOVE YOUR LEGS');
  for (let i = 0; i < 90 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
  expect(await attr(page, 'player-pose'), 'the English active contact draws pose 2').toBe('2');
  await page.screenshot({ path: path.join(shots(), 'angelika-crouch-slip-nudge-contact-1366x768-en.png') });
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});
