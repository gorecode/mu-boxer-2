import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Angelika's crouching rear-kick sweep «Сцена закрыта» (#1101) on the real DEV
 * surfaces: the stand stages Angelika in the lead seat and the held Down +
 * Rear Kick press starts the registered `angelikaCrouchSweep` clip by keyboard —
 * including a remapped Rear Kick key — by an API-emulated pad and by the touch
 * panel. The real training dummy witnesses a clean hit for −18 with the
 * ordinary knockdown and wake-up, the crouching guard holding the single low
 * contact, a far whiff and a usable recovery at the gameplay camera; the cel
 * clock replays crouch → sweep-load → crouch-sweep → recoil → sweep-load →
 * crouch, releasing Down before the command refuses and releasing it during
 * the committed clip finishes the clip and stands after it, a held Rear Kick
 * never doubles the execution, and the neutral Rear Kick keeps the #1097
 * standing rehearsal-kick route of its own spec. The stand move list names
 * «Сцена закрыта» with its Down + Rear Kick command and the Animation Viewer
 * stages both attacks and mirrors both facings. Public pickers, the Story
 * queue and the named CPU policy stay their own tasks (#1090, #1091).
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1101');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, options: { rearKick?: string[]; locale?: 'ru' | 'en' } = {}): Promise<void> => page.addInitScript(({ rearKick, locale }) => {
  localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
    controls: { keyboard: { p1: { rearKick } } },
  }));
}, { rearKick: options.rearKick ?? ['KeyM'], locale: options.locale ?? 'ru' }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { rearKick?: string[]; locale?: 'ru' | 'en' } = {}): Promise<void> {
  await settings(page, options);
  await page.clock.install({ time: new Date('2026-12-23T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(options.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 15_000 });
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
    await page.locator('#training-dummy').evaluate((select, value) => { (select as HTMLSelectElement).value = value; }, value);
    await page.locator('#training-mode').check();
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await arena(page).focus();
  }
  await page.clock.runFor(120);
}

/** The knocked-down dummy finishes its transfer, lies for its delay and wakes up. */
async function wakeDummy(page: Page): Promise<void> {
  await page.clock.runFor(2400);
}

async function walkTo(page: Page, key: string, stop: number, closer = true): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 600 && (closer ? await gap(page) > stop : await gap(page) < stop); i++) await page.clock.runFor(40);
  await page.keyboard.up(key);
  await page.clock.runFor(200);
}

async function tapKey(page: Page, code = 'KeyM'): Promise<void> {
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

async function padDownKick(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, true); });
  await page.clock.runFor(40);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 3, true); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 3, false); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

async function dragDownKick(page: Page, rearKick = 'KeyM'): Promise<void> {
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await tapKey(page, rearKick);
}

test.beforeAll(() => {
});

test('the held Down + Rear Kick press lands the crouching sweep on the idle dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'angelika');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await walkTo(page, 'KeyD', 140);
  expect(await gap(page), 'the walk stops inside the sweeping slipper reach').toBeLessThanOrEqual(141);

  const hp0 = await hpNow(page, 'worker');
  const rootX = Number(await attr(page, 'player-x'));
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  expect(await attr(page, 'player-pose'), 'the held Down enters the declared crouch pose').toBe('6');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-crouch-entry-p1-1366x768-ru.png') });
  await tapKey(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await celShot(page, 'player', 'windup', 'angelika-crouch-sweep-windup-p1-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'the windup draws the sweep-load preparation cel').toBe('1');
  await celShot(page, 'player', 'active', 'angelika-crouch-sweep-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-pose'), 'the contact draws the crouch-sweep cel').toBe('2');
  expect(await attr(page, 'player-contacts'), 'the clean hit resolves the contact').toContain('0');
  expect(Number(await attr(page, 'player-x')), 'the sweep keeps the anchored root').toBe(rootX);
  await celShot(page, 'player', 'recovery', 'angelika-crouch-sweep-recovery-p1-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'the recovery returns through sweep-load').toBe('1');
  // Release Down during the recovery: the committed clip finishes and the stance rises after it.
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the clean hit takes exactly the sweep damage').toBe(hp0 - 18);
  await page.clock.runFor(40);
  expect(['0', '1'], 'with Down released the stance returns to an idle cel').toContain(await attr(page, 'player-pose'));
  expect(Number(await attr(page, 'player-x')), 'the whole clip keeps the root fixed').toBe(rootX);
  await wakeDummy(page);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('a held Down through the clip returns to the crouch and a held Rear Kick never repeats', async ({ page }, info) => {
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
  await page.keyboard.down('KeyM');
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  // Keep both buttons held well past the 0.57 s clip: no second execution follows.
  await page.clock.runFor(1100);
  expect(await attr(page, 'player-action'), 'a held Rear Kick across the recovery never starts a second sweep').toBe('');
  expect(await hpNow(page, 'worker'), 'the held buttons score exactly one sweep hit').toBe(hp0 - 18);
  expect(await attr(page, 'player-pose'), 'the held Down returns the finished clip to the crouch pose').toBe('6');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-held-crouch-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyM');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1'], 'releasing Down after the clip returns to the idle stance').toContain(await attr(page, 'player-pose'));
  await wakeDummy(page);
  expect(errors).toEqual([]);
});

test('releasing Down before the command refuses and the neutral Rear Kick and Light routes keep their own answers', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);

  // A neutral Light press takes the installed standing near-hand slap first
  // (#1093) and the alternation then offers the far-hand backhand (#1094);
  // the crouching sweep below still needs its held Down.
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

  // The neutral Rear Kick press takes the #1097 rehearsal kick route (its
  // own spec); the crouching sweep below still needs its held Down. The
  // calibrated kick reaches from its longer contact band, so step out of
  // body separation into that band first.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 270; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  const hpAfterStanding = await hpNow(page, 'worker');
  await tapKey(page);
  await actionBecomes(page, 'player', 'angelikaRehearsalKick');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-action'), 'the standing clip returns to idle').toBe('');
  expect(await hpNow(page, 'worker'), 'the standing kick scores its own single contact').toBe(hpAfterStanding - 12);
  await walkTo(page, 'KeyD', 140);

  // Releasing Down before the command returns to standing and the Rear Kick press is refused.
  const hpAfterWalk = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyM');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyM');
  await page.clock.runFor(200);
  expect(await attr(page, 'player-action'), 'releasing Down before the Rear Kick press refuses the crouching sweep').toBe('');
  expect(await hpNow(page, 'worker'), 'the refused press scores nothing').toBe(hpAfterWalk);

  // Releasing Down after startup keeps the committed low clip through its recovery.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(80);
  await tapKey(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await page.keyboard.up('KeyS');
  for (let i = 0; i < 60 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
  expect(await attr(page, 'player-cel'), 'the committed clip reaches its active contact').toBe('active');
  expect(await attr(page, 'player-pose'), 'the low contact cel stays drawn after Down releases').toBe('2');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-down-released-startup-p1-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the committed clip still lands its one sweep hit on top of the standing clips').toBe(hpAfterWalk - 18);
  await page.clock.runFor(80);
  expect(['0', '1'], 'with Down already released the stance returns to idle after the clip').toContain(await attr(page, 'player-pose'));
  await wakeDummy(page);
  expect(errors).toEqual([]);
});

test('the crouching guard holds the sweep and a far press whiffs with a usable recovery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await celShot(page, 'player', 'active', 'angelika-crouch-sweep-guard-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the crouching guard holds the low sweep without health damage').toBe(hp0);

  await setDummy(page, 'idle');
  await page.clock.runFor(400);
  // Retreat beyond the measured slipper reach before the whiff press.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the crouching sweep reach').toBeGreaterThanOrEqual(290);
  const farHp = await hpNow(page, 'worker');
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await celShot(page, 'player', 'active', 'angelika-crouch-sweep-whiff-p1-1366x768-ru.png');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-whiff-arena-p1-1366x768-ru.png') });
  // The recovery is usable: walking back in and pressing again lands the single sweep contact.
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the recovered sweep lands its own single contact').toBe(farHp - 18);
  await wakeDummy(page);
  expect(errors).toEqual([]);
});

test('the remapped Rear Kick key starts the crouching sweep and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { rearKick: ['KeyO'] });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await dragDownKick(page, 'KeyM');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await dragDownKick(page, 'KeyO');
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  expect(await hpNow(page, 'worker'), 'the remapped Down + Rear Kick press lands the same single contact').toBe(hp0 - 18);
  await wakeDummy(page);
  expect(errors).toEqual([]);
});

test('the emulated pad Down + Rear Kick starts the same crouching sweep on the shared route', async ({ page }, info) => {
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
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad press lands the same single contact').toBe(hp0 - 18);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 13, false); });
  await wakeDummy(page);
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the crouching sweep exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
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
  await walkTo(page, 'KeyD', 140);
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the crouching sweep exactly once').toBe(200 - 18);
  await page.keyboard.up('KeyS');
  await wakeDummy(page);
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
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-idle-p2-mirrored-1366x768-ru.png') });

  const frame = page.locator('#viewer-canvas');
  await page.clock.resume();
  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchSweep&out=hit`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaCrouchSweep:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer offers the crouching sweep beside the base states').toEqual(expect.arrayContaining([
    'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep', 'angelikaBackToMark', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko',
  ]));
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  // Contact midpoint: 0.14 s windup + half of the 0.09 s active window.
  const contactStep = Math.round((0.14 + 0.045) / (1 / 120));
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaCrouchSweep-2');
  await frame.screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-viewer-hit-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchSweep&out=whiff`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaCrouchSweep:whiff');
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaCrouchSweep-2');
  await frame.screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-viewer-whiff-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchSweep&out=hit&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirrored).toHaveAttribute('data-scene', 'angelika:angelikaCrouchSweep:hit');
  await expect(mirrored).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirrored).toHaveAttribute('data-sprite', 'angelikaCrouchSweep-2');
  await mirrored.screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-viewer-hit-side-m1-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaCrouchSweep&out=whiff&side=-1`);
  const mirroredWhiff = page.locator('#viewer-canvas');
  await expect(mirroredWhiff).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirroredWhiff).toHaveAttribute('data-scene', 'angelika:angelikaCrouchSweep:whiff');
  await expect(mirroredWhiff).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirroredWhiff).toHaveAttribute('data-sprite', 'angelikaCrouchSweep-2');
  await mirroredWhiff.screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-viewer-whiff-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the stand move list names the crouching sweep with its Down + Rear Kick command', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Сцена закрыта' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('↓');
  await expect(row).toContainText('M');
  expect(errors).toEqual([]);
});

test('the touch states hold Down and tap Rear Kick for the crouching sweep', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-23T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 15_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-23T10:00:00Z'));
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
  expect(await gap(page), 'the touch walk stops inside the sweeping slipper reach').toBeLessThanOrEqual(141);
  const downPoint = await center('down', 2);
  const kickPoint = await center('rearKick', 3);
  const hp0 = await hpNow(page, 'worker');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [downPoint, kickPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [downPoint] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await celShot(page, 'player', 'active', 'angelika-crouch-sweep-touch-p1-360x800-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch press lands the same single contact').toBe(hp0 - 18);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await wakeDummy(page);
  expect(errors).toEqual([]);
});

test('the crouching sweep contact stays framed across the required RU viewports', async ({ page }, info) => {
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
    await actionBecomes(page, 'player', 'angelikaCrouchSweep');
    for (let i = 0; i < 90 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
    expect(await attr(page, 'player-cel'), `${width}x${height}: the active contact cel is live`).toBe('active');
    expect(await attr(page, 'player-pose'), `${width}x${height}: the contact cel draws pose 2`).toBe('2');
    const canvas = await arena(page).boundingBox();
    expect(canvas, `${width}x${height}: the arena canvas has a visible box`).not.toBeNull();
    expect(canvas!.width, `${width}x${height}: the arena canvas keeps a usable width`).toBeGreaterThan(200);
    expect(canvas!.height, `${width}x${height}: the arena canvas keeps a usable height`).toBeGreaterThan(100);
    await page.screenshot({ path: path.join(shots(), `angelika-crouch-sweep-contact-${width}x${height}-ru.png`) });
    await actionClears(page, 'player');
    await page.keyboard.up('KeyS');
    await wakeDummy(page);
    await page.clock.runFor(120);
  }
  expect(errors).toEqual([]);
});

test('the English HUD names the crouching sweep and keeps the active contact framed', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await dragDownKick(page);
  await actionBecomes(page, 'player', 'angelikaCrouchSweep');
  await expect(page.locator('#player-technique')).toContainText('SCENE CLOSED');
  for (let i = 0; i < 90 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
  expect(await attr(page, 'player-pose'), 'the English active contact draws pose 2').toBe('2');
  await page.screenshot({ path: path.join(shots(), 'angelika-crouch-sweep-contact-1366x768-en.png') });
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  await wakeDummy(page);
  expect(errors).toEqual([]);
});
