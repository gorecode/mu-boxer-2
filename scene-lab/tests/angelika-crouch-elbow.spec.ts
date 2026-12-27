import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Angelika's crouching rising elbow «В очередь» (#1099) on the real DEV
 * surfaces: the stand stages Angelika in the lead seat and the held Down +
 * Heavy press starts the registered `angelikaCrouchElbow` clip by keyboard —
 * including a remapped Heavy key — by an API-emulated pad and by the touch
 * panel. The real training dummy witnesses a clean hit for −14, either guard
 * holding the single mid contact, a far whiff and a usable recovery at the
 * gameplay camera; the cel clock replays crouch → low-hand-load →
 * crouch-elbow → recoil → low-hand-load → crouch, releasing Down before the
 * command refuses and releasing it during the committed clip finishes the
 * clip and stands after it, a held Heavy never doubles the execution, the
 * neutral Heavy now takes the Overhead Crack (#1185) at the spacing its
 * authored tip region reaches, and the
 * standing Light side selection stays untouched. The stand move list names «В очередь» with its
 * Down + Heavy command and the Animation Viewer stages and mirrors both
 * facings. Public pickers, the Story queue and the named CPU policy stay
 * their own tasks (#1090, #1091).
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1099');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, options: { heavy?: string[]; locale?: 'ru' | 'en' } = {}): Promise<void> => page.addInitScript(({ heavy, locale }) => {
  localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
    controls: { keyboard: { p1: { heavy } } },
  }));
}, { heavy: options.heavy ?? ['KeyK'], locale: options.locale ?? 'ru' }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { heavy?: string[]; locale?: 'ru' | 'en' } = {}): Promise<void> {
  await settings(page, options);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(options.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 15_000 });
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
  for (let i = 0; i < 160 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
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

async function padDownHeavy(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, true); });
  await page.clock.runFor(40);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, true); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, false); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

async function dragDownHeavy(page: Page, heavy = 'KeyK'): Promise<void> {
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await tapHeavy(page, heavy);
}

test.beforeAll(() => {
});

test('the held Down + Heavy press lands the crouching rising elbow on the idle dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'angelika');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await walkTo(page, 'KeyD', 140);
  expect(await gap(page), 'the walk stops inside the crouching rising elbow reach').toBeLessThanOrEqual(141);

  const hp0 = await hpNow(page, 'worker');
  const rootX = Number(await attr(page, 'player-x'));
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  expect(await attr(page, 'player-pose'), 'the held Down enters the declared crouch pose').toBe('6');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-crouch-entry-p1-1366x768-ru.png') });
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await celShot(page, 'player', 'windup', 'angelika-crouch-elbow-windup-p1-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'the windup draws the low-hand-load preparation cel').toBe('1');
  await celShot(page, 'player', 'active', 'angelika-crouch-elbow-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-pose'), 'the contact draws the crouch-elbow cel').toBe('2');
  expect(await attr(page, 'player-contacts'), 'the clean hit resolves the contact').toContain('0');
  expect(Number(await attr(page, 'player-x')), 'the rising elbow keeps the anchored root').toBe(rootX);
  await celShot(page, 'player', 'recovery', 'angelika-crouch-elbow-recovery-p1-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'the recovery returns through low-hand-load').toBe('1');
  // Release Down during the recovery: the committed clip finishes and the stance rises after it.
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the clean hit takes exactly the heavy damage').toBe(hp0 - 14);
  await page.clock.runFor(40);
  expect(['0', '1'], 'with Down released the stance returns to an idle cel').toContain(await attr(page, 'player-pose'));
  expect(Number(await attr(page, 'player-x')), 'the whole clip keeps the root fixed').toBe(rootX);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('a held Down through the clip returns to the crouch and a held Heavy never repeats', async ({ page }, info) => {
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
  await page.keyboard.down('KeyK');
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  // Keep both buttons held well past the 0.52 s clip: no second execution follows.
  await page.clock.runFor(1100);
  expect(await attr(page, 'player-action'), 'a held Heavy across the recovery never starts a second rising elbow').toBe('');
  expect(await hpNow(page, 'worker'), 'the held buttons score exactly one heavy hit').toBe(hp0 - 14);
  expect(await attr(page, 'player-pose'), 'the held Down returns the finished clip to the crouch pose').toBe('6');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-held-crouch-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyK');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1'], 'releasing Down after the clip returns to the idle stance').toContain(await attr(page, 'player-pose'));
  expect(errors).toEqual([]);
});

test('releasing Down before the command refuses and the neutral Heavy and Light routes keep their own answers', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);

  // A neutral Light press takes the installed standing near-hand slap first
  // (#1093) and the alternation then offers the far-hand backhand (#1094);
  // the crouching elbow below still needs its held Down.
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'angelikaNearPalm');
  await actionClears(page, 'player');
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'angelikaFarBackhand');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-action'), 'the standing clips return to idle').toBe('');

  // The neutral Heavy press now takes the Overhead Crack (#1185, its own spec)
  // at the spacing its authored tip region reaches; the crouching elbow below
  // still needs its held Down.
  await walkTo(page, 'KeyA', 490, false);
  const hpAfterStanding = await hpNow(page, 'worker');
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-action'), 'the standing crack returns to idle').toBe('');
  expect(await hpNow(page, 'worker'), 'the neutral Heavy lands the standing crack').toBe(hpAfterStanding - 14);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-neutral-overhead-crack-p1-1366x768-ru.png') });
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);

  // Releasing Down before the command returns to standing and the Heavy press is refused.
  const hpAfterBump = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyK');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyK');
  await page.clock.runFor(200);
  expect(await attr(page, 'player-action'), 'releasing Down before the Heavy press refuses the crouching elbow').toBe('');
  expect(await hpNow(page, 'worker'), 'the refused press scores nothing beyond the standing clip').toBe(hpAfterBump);

  // Releasing Down after startup keeps the committed low clip through its recovery.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await page.keyboard.up('KeyS');
  for (let i = 0; i < 60 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
  expect(await attr(page, 'player-cel'), 'the committed clip reaches its active contact').toBe('active');
  expect(await attr(page, 'player-pose'), 'the low contact cel stays drawn after Down releases').toBe('2');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-down-released-startup-p1-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the committed clip still lands its one heavy hit on top of the standing clips').toBe(hpAfterBump - 14);
  await page.clock.runFor(80);
  expect(['0', '1'], 'with Down already released the stance returns to idle after the clip').toContain(await attr(page, 'player-pose'));
  expect(errors).toEqual([]);
});

test('the standing dummy guard holds the mid rising elbow and a far press whiffs with a usable recovery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await dragDownHeavy(page);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await celShot(page, 'player', 'active', 'angelika-crouch-elbow-guard-p1-1366x768-ru.png');
  expect(await attr(page, 'worker-block'), 'the dummy holds its standing guard').toBe('true');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the standing guard holds the mid rising elbow without health damage').toBe(hp0);

  await setDummy(page, 'idle');
  await page.clock.runFor(400);
  // Retreat beyond the measured elbow reach before the whiff press.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the crouching rising elbow reach').toBeGreaterThanOrEqual(290);
  const farHp = await hpNow(page, 'worker');
  await dragDownHeavy(page);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await celShot(page, 'player', 'active', 'angelika-crouch-elbow-whiff-p1-1366x768-ru.png');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-whiff-arena-p1-1366x768-ru.png') });
  // The recovery is usable: walking back in and pressing again lands the single heavy contact.
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await dragDownHeavy(page);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the recovered rising elbow lands its own single contact').toBe(farHp - 14);
  expect(errors).toEqual([]);
});

test('the remapped Heavy key starts the crouching rising elbow and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { heavy: ['KeyO'] });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await dragDownHeavy(page, 'KeyK');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await dragDownHeavy(page, 'KeyO');
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the remapped Down + Heavy press lands the same single contact').toBe(hp0 - 14);
  expect(errors).toEqual([]);
});

test('the emulated pad Down + Heavy starts the same crouching rising elbow on the shared route', async ({ page }, info) => {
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
  await padDownHeavy(page);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad press lands the same single contact').toBe(hp0 - 14);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, false); });
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the crouching rising elbow exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await dragDownHeavy(page);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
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
  await dragDownHeavy(page);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the crouching rising elbow exactly once').toBe(200 - 14);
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
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-idle-p2-mirrored-1366x768-ru.png') });

  const frame = page.locator('#viewer-canvas');
  await page.clock.resume();
  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchElbow&out=hit`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaCrouchElbow:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer offers the crouching rising elbow beside the base states').toEqual(expect.arrayContaining([
    'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep', 'angelikaBackToMark', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko',
  ]));
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  // Contact midpoint: 0.12 s windup + half of the 0.09 s active window.
  const contactStep = Math.round((0.12 + 0.045) / (1 / 120));
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaCrouchElbow-2');
  await frame.screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-viewer-hit-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchElbow&out=whiff`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaCrouchElbow:whiff');
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaCrouchElbow-2');
  await frame.screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-viewer-whiff-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchElbow&out=hit&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirrored).toHaveAttribute('data-scene', 'angelika:angelikaCrouchElbow:hit');
  await expect(mirrored).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirrored).toHaveAttribute('data-sprite', 'angelikaCrouchElbow-2');
  await mirrored.screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-viewer-hit-side-m1-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchElbow&out=whiff&side=-1`);
  const mirroredWhiff = page.locator('#viewer-canvas');
  await expect(mirroredWhiff).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirroredWhiff).toHaveAttribute('data-scene', 'angelika:angelikaCrouchElbow:whiff');
  await expect(mirroredWhiff).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirroredWhiff).toHaveAttribute('data-sprite', 'angelikaCrouchElbow-2');
  await mirroredWhiff.screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-viewer-whiff-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the stand move list names the crouching rising elbow with its Down + Heavy command', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'В очередь' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('↓');
  await expect(row).toContainText('K');
  expect(errors).toEqual([]);
});

test('the touch states hold Down and tap Heavy for the crouching rising elbow', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 15_000 });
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
  expect(box!.height, 'the heavy button height').toBeGreaterThanOrEqual(40);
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
  expect(await gap(page), 'the touch walk stops inside the crouching rising elbow reach').toBeLessThanOrEqual(141);
  const downPoint = await center('down', 2);
  const heavyPoint = await center('heavy', 3);
  const hp0 = await hpNow(page, 'worker');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint, heavyPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [downPoint] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await celShot(page, 'player', 'active', 'angelika-crouch-elbow-touch-p1-360x800-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch press lands the same single contact').toBe(hp0 - 14);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(errors).toEqual([]);
});

test('the crouching rising elbow contact stays framed across the required RU viewports plus the EN HUD name', async ({ page }, info) => {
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
    await dragDownHeavy(page);
    await actionBecomes(page, 'player', 'angelikaCrouchElbow');
    for (let i = 0; i < 90 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
    expect(await attr(page, 'player-cel'), `${width}x${height}: the active contact cel is live`).toBe('active');
    expect(await attr(page, 'player-pose'), `${width}x${height}: the contact cel draws pose 2`).toBe('2');
    const canvas = await arena(page).boundingBox();
    expect(canvas, `${width}x${height}: the arena canvas has a visible box`).not.toBeNull();
    expect(canvas!.width, `${width}x${height}: the arena canvas keeps a usable width`).toBeGreaterThan(200);
    expect(canvas!.height, `${width}x${height}: the arena canvas keeps a usable height`).toBeGreaterThan(100);
    await page.screenshot({ path: path.join(shots(), `angelika-crouch-elbow-contact-${width}x${height}-ru.png`) });
    await actionClears(page, 'player');
    await page.keyboard.up('KeyS');
    await page.clock.runFor(120);
  }
  expect(errors).toEqual([]);
});

test('the English HUD names the crouching rising elbow and keeps the active contact framed', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await dragDownHeavy(page);
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await expect(page.locator('#player-technique')).toContainText('TO THE QUEUE');
  for (let i = 0; i < 90 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
  expect(await attr(page, 'player-pose'), 'the English active contact draws pose 2').toBe('2');
  await page.screenshot({ path: path.join(shots(), 'angelika-crouch-elbow-contact-1366x768-en.png') });
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});
