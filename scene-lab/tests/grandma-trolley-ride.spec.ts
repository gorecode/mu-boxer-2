import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';

/**
 * Grandma's Trolley Ride (#1137): the pinned specials-v2 art with separate
 * character and tartan trolley prop images on the real hosts at the game
 * camera — keyboard, API-emulated pad and touch Forward → Forward + Lead Kick
 * chords in both facings, the mounted mount/ride/step-off/parked prop phases,
 * clean low trip into ordinary knockdown, low guard block and answer, wall /
 * interruption reset, denied inputs and existing priority routes, the
 * Animation Viewer and pause guide, responsive viewports, and the named CPU in
 * the live Queue Story chapter and active Free Practice. Screenshots land under
 * docs/verification/issue-1137/.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1137');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  return Number((await page.locator(`#${seat}-hp`).innerText()).split('/')[0]!.trim());
};
const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };

const settings = (page: Page, options: { locale?: 'ru' | 'en'; p1?: typeof P1_KEYS; camera?: boolean } = {}): Promise<void> =>
  page.addInitScript(({ locale, p1, p2, camera }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: camera },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', p1: options.p1 ?? P1_KEYS, p2: P2_KEYS, camera: options.camera ?? true }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { locale?: 'ru' | 'en'; camera?: boolean } = {}): Promise<void> {
  await settings(page, options);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(options.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 20_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await expect(page.locator('#training-mode')).not.toBeChecked();
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  if (options.camera !== false) await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function walkTo(page: Page, key: string, stop: number, closer = true): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 700 && (closer ? await gap(page) > stop : await gap(page) < stop); i++) await page.clock.runFor(40);
  await page.keyboard.up(key);
  await page.clock.runFor(120);
}

async function seatFacing(page: Page, seat: 'p1' | 'p2'): Promise<1 | -1> {
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const raw = await arena(page).getAttribute(`data-${meSeat}-facing`);
  if (raw) return Number(raw) > 0 ? 1 : -1;
  return Number(await attr(page, `${otherSeat}-x`)) >= Number(await attr(page, `${meSeat}-x`)) ? 1 : -1;
}

/** Real keyboard relative Forward → Forward + Lead Kick chord on the chosen human seat. */
async function keyboardTrolley(page: Page, seat: 'p1' | 'p2' = 'p1'): Promise<void> {
  const facing = await seatFacing(page, seat);
  const forwardKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const kickKey = seat === 'p1' ? 'KeyN' : 'Digit3';
  await page.keyboard.down(forwardKey);
  await page.clock.runFor(40);
  await page.keyboard.up(forwardKey);
  await page.clock.runFor(40);
  await page.keyboard.down(forwardKey);
  await page.clock.runFor(40);
  await page.keyboard.up(forwardKey);
  await page.clock.runFor(30);
  await page.keyboard.down(kickKey);
  await page.clock.runFor(30);
  await page.keyboard.up(kickKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 260 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function waitTrolley(page: Page, seat: 'player' | 'worker', expected: string | ((value: string) => boolean), maxSteps = 100): Promise<boolean> {
  for (let i = 0; i < maxSteps; i++) {
    const value = await attr(page, `${seat}-trolley`);
    if (typeof expected === 'string' ? value === expected : expected(value)) return true;
    await page.clock.runFor(4);
  }
  return false;
}

async function shot(page: Page, name: string): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots, name) });
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await page.goto(`${origin}/game.html?lang=ru`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1Char}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2Char}`).click();
  await page.locator('#versus-ready-p2').click();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 150; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('DEV stand at game camera: keyboard Forward → Forward + Lead Kick mounts, rides, lands one low knockdown trip and steps off through every trolley phase (#1137)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and game-camera evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  expect(await attr(page, 'player-trolley')).toBe('');
  expect(await gap(page)).toBeGreaterThan(600);
  const hp0 = await hpNow(page, 'worker');
  const x0 = Number(await attr(page, 'player-x'));
  const otherX0 = Number(await attr(page, 'worker-x'));
  await keyboardTrolley(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyRide');
  await expect(page.locator('#player-technique')).toContainText('НАЕЗД НА ТЕЛЕЖКЕ');
  expect(await attr(page, 'player-trolley-slot')).toBe('busy');

  // Mount windup: one foot on the chassis, the tartan trolley drawn ahead.
  expect(await waitTrolley(page, 'player', value => value.startsWith('cart@mount:'), 100)).toBe(true);
  expect(await attr(page, 'player-cel')).toBe('windup');
  await shot(page, 'trolley-ride-mount-windup-1366x768-ru.png');

  // Ride: both feet on the deck, the same owned trolley and root travelling forward.
  expect(await waitTrolley(page, 'player', value => value.startsWith('cart@ride:'), 120)).toBe(true);
  const xRide = Number(await attr(page, 'player-x'));
  expect(xRide).toBeGreaterThan(x0 + 10);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  await shot(page, 'trolley-ride-active-ride-1366x768-ru.png');

  // Low contact: one -18 trip into the ordinary down reaction / knockdown.
  for (let i = 0; i < 140 && await hpNow(page, 'worker') === hp0 && await attr(page, 'player-action') === 'grandmaTrolleyRide'; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'worker'), 'one clean low trip takes exactly 18 HP').toBe(hp0 - 18);
  expect(await attr(page, 'worker-reaction')).toBe('down');
  expect(await attr(page, 'player-contacts')).toContain('0');
  await shot(page, 'trolley-ride-contact-1366x768-ru.png');

  // Step-off recovery: distinct one-foot cart-mount pose on the same owned trolley.
  expect(await waitTrolley(page, 'player', value => value.startsWith('cart@mount:'), 220)).toBe(true);
  expect(await attr(page, 'player-cel')).toBe('recovery');
  await shot(page, 'trolley-ride-step-off-recovery-1366x768-ru.png');

  // Parked beside the returned stance.
  expect(await waitTrolley(page, 'player', value => value.startsWith('cart@free:'), 100)).toBe(true);
  await shot(page, 'trolley-ride-parked-recovery-1366x768-ru.png');

  await actionClears(page, 'player');
  expect(await attr(page, 'player-trolley')).toBe('');
  expect(await attr(page, 'player-trolley-slot')).toBe('ready');
  expect(['down', '']).toContain(await attr(page, 'worker-reaction'));
  for (let i = 0; i < 260 && await attr(page, 'worker-reaction') !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-reaction'), 'the ordinary knockdown wake-up finishes to neutral').toBe('');
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  const travel = Number(await attr(page, 'player-x')) - x0;
  expect(travel, 'contact stops the ride before the travel cap').toBeGreaterThan(50);
  expect(travel, 'the ride stays inside its committed travel cap').toBeLessThan(455);
  expect(Number(await attr(page, 'worker-x'))).toBeGreaterThan(otherX0);
  await page.clock.runFor(120);
  await shot(page, 'trolley-ride-aftermath-1366x768-ru.png');

  // Far whiff outside the approach band: full travel cap, parked cart, zero damage.
  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await waitPhase(page, 'fighting');
  await arena(page).focus();
  await walkTo(page, 'KeyA', 900, false);
  const farHp = await hpNow(page, 'worker');
  expect(await gap(page)).toBeGreaterThanOrEqual(880);
  await keyboardTrolley(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyRide');
  let sawParked = false;
  for (let i = 0; i < 240 && await attr(page, 'player-action') === 'grandmaTrolleyRide'; i++) {
    if ((await attr(page, 'player-trolley')).startsWith('cart@free:')) sawParked = true;
    await page.clock.runFor(8);
  }
  expect(sawParked, 'the full-cap whiff still plays the parked-cart recovery').toBe(true);
  expect(await hpNow(page, 'worker'), 'the far whiff scores nothing').toBe(farHp);
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'player-trolley-slot')).toBe('ready');
  await shot(page, 'trolley-ride-whiff-1366x768-ru.png');
  expect(errors).toEqual([]);
});

test('DEV stand keyboard keeps priority and denied input: plain Light, Down + chords, guard and the existing Ticket/Queue/Umbrella routes (#1137)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard routes');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await arena(page).focus();

  // Plain Lead Kick keeps the standing scuff.
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'grandmaScuff');
  await actionClears(page, 'player');
  await page.clock.runFor(120);

  // Held Down + Lead Kick starts the crouching nudge, not the standing ride.
  await page.keyboard.down('KeyS'); await page.clock.runFor(60);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'grandmaLowNudge');
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  await page.clock.runFor(120);

  // Held guard refuses the chord and does not buffer it.
  await page.keyboard.down('KeyL'); await page.clock.runFor(60);
  await keyboardTrolley(page, 'p1');
  await page.clock.runFor(100);
  expect(await attr(page, 'player-action')).not.toBe('grandmaTrolleyRide');
  await page.keyboard.up('KeyL');
  await page.clock.runFor(80);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'grandmaScuff');
  await actionClears(page, 'player');
  await page.clock.runFor(120);

  // Existing relative special histories remain intact.
  await page.keyboard.down('KeyA'); await page.clock.runFor(40); await page.keyboard.up('KeyA'); await page.clock.runFor(40);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(30);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'grandmaTicket');
  await actionClears(page, 'player');
  await page.clock.runFor(80);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(40);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(30);
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'grandmaQueue');
  await actionClears(page, 'player');
  await page.clock.runFor(80);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(40);
  await page.keyboard.down('KeyA'); await page.clock.runFor(40); await page.keyboard.up('KeyA'); await page.clock.runFor(30);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('API-emulated standard pad Forward → Forward + Lead Kick mounts the trolley and lands the low trip (#1137)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const make = (id: string, index: number) => ({
      id, index, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = [make('Xbox Wireless Controller', 0)];
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads.filter(pad => pad.connected) });
    (window as unknown as { __pads: { setButton(slot: number, index: number, pressed: boolean): void } }).__pads = {
      setButton(slot, index, pressed) {
        const pad = pads[slot]!;
        pad.buttons[index] = { pressed, touched: pressed, value: pressed ? 1 : 0 };
        pad.timestamp += 1;
      },
    };
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  const padButton = (index: number, pressed: boolean) => page.evaluate(({ i, p }) => {
    (window as unknown as { __pads: { setButton(slot: number, index: number, pressed: boolean): void } }).__pads.setButton(0, i, p);
  }, { i: index, p: pressed });
  for (let attempt = 0; attempt < 5 && !(await page.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
    await padButton(0, true);
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await padButton(0, false);
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  await page.clock.runFor(200);
  expect(await page.locator('#gamepad-state').innerText()).toContain('ГОТОВ');
  await arena(page).focus();
  const hp0 = await hpNow(page, 'worker');
  // D-pad right (15) twice, then Lead Kick (button 1).
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(40);
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(30);
  await padButton(1, true); await page.clock.runFor(30); await padButton(1, false);
  await actionBecomes(page, 'player', 'grandmaTrolleyRide');
  expect(await waitTrolley(page, 'player', value => value.startsWith('cart@ride:'), 120)).toBe(true);
  for (let i = 0; i < 140 && await hpNow(page, 'worker') === hp0; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 18);
  expect(await attr(page, 'worker-reaction')).toBe('down');
  await shot(page, 'trolley-ride-pad-contact-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('public Versus two-human P2 Grandma facing left trips P1 Boxer, low guard holds it, and an interruption resets the trolley (#1137)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public Versus keyboard routes');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await openVersusTwoHuman(page, 'boxer', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  expect(await seatFacing(page, 'p2')).toBe(-1);
  // Keep the pair in the committed approach band while giving the ride visible travel.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 620; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  const hpP0 = await hpNow(page, 'player'), px0 = Number(await attr(page, 'player-x'));
  await keyboardTrolley(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaTrolleyRide');
  expect(await waitTrolley(page, 'worker', value => value.startsWith('cart@mount:'), 100)).toBe(true);
  await shot(page, 'trolley-ride-versus-p2-facing-left-startup-1366x768-ru.png');
  expect(await waitTrolley(page, 'worker', value => value.startsWith('cart@ride:'), 120)).toBe(true);
  for (let i = 0; i < 140 && await hpNow(page, 'player') === hpP0; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'player'), 'P2 human Grandma clean low trip deals 18 to P1').toBe(hpP0 - 18);
  expect(await attr(page, 'player-reaction')).toBe('down');
  await shot(page, 'trolley-ride-versus-p2-facing-left-contact-1366x768-ru.png');
  await actionClears(page, 'worker');
  await page.clock.runFor(160);
  const cleanPush = Math.abs(Number(await attr(page, 'player-x')) - px0);
  expect(cleanPush, 'clean low trip push is visible').toBeGreaterThan(15);
  for (let i = 0; i < 300 && await attr(page, 'player-reaction') !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, 'player-reaction'), 'P1 Boxer finishes the ordinary knockdown wake-up').toBe('');

  // A held crouching low guard holds the low band with no damage and a smaller push.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 510; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  const guardNow = async (): Promise<number> => Number(await page.locator('#player-guard').getAttribute('aria-valuenow'));
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyL');
  await page.clock.runFor(80);
  const hpGuard0 = await hpNow(page, 'player'), pxGuard0 = Number(await attr(page, 'player-x')), guard0 = await guardNow();
  await keyboardTrolley(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaTrolleyRide');
  let blocked = false;
  for (let i = 0; i < 160 && !blocked; i++) {
    blocked = await guardNow() < guard0 || await attr(page, 'player-reaction') === 'guard';
    if (!blocked) await page.clock.runFor(8);
  }
  expect(blocked, 'the crouching low guard holds the low trolley contact').toBe(true);
  await shot(page, 'trolley-ride-versus-p2-low-guard-block-1366x768-ru.png');
  await page.keyboard.up('KeyS');
  await page.keyboard.up('KeyL');
  await actionClears(page, 'worker');
  await page.clock.runFor(120);
  expect(await hpNow(page, 'player'), 'the low guard takes no health damage').toBe(hpGuard0);
  const guardPush = Math.abs(Number(await attr(page, 'player-x')) - pxGuard0);
  expect(guardPush).toBeGreaterThan(2);
  expect(guardPush).toBeLessThan(cleanPush - 2);

  // Interruption: P1 Boxer's quick jab clears P2's mount and the prop; a fresh chord works later.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 260; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  const hpInterrupt = await hpNow(page, 'player');
  await keyboardTrolley(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaTrolleyRide');
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  let interrupted = false;
  for (let i = 0; i < 80; i++) {
    if (await attr(page, 'worker-action') === '' && await attr(page, 'worker-trolley') === '') { interrupted = true; break; }
    await page.clock.runFor(8);
  }
  expect(interrupted, 'the Boxer jab interrupts the mount and clears the trolley prop').toBe(true);
  expect(await attr(page, 'worker-trolley'), 'interrupted action leaves no trolley prop').toBe('');
  expect(await attr(page, 'worker-trolley-slot'), 'the shared trolley slot returns ready after the abort').toBe('ready');
  expect(await hpNow(page, 'player'), 'the interrupted trolley never lands').toBe(hpInterrupt);
  await page.clock.runFor(420);
  await shot(page, 'trolley-ride-versus-interrupted-1366x768-ru.png');
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 520; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  await keyboardTrolley(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaTrolleyRide');
  await actionClears(page, 'worker');
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Trolley Ride and stage hit, low guard block and whiff in both facings (#1137)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Наезд на тележке' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('N');
  await expect(row).toContainText('→ ×2');
  await page.screenshot({ path: path.join(shots, 'trolley-ride-guide-entry-1366x768-ru.png') });
  await page.keyboard.press('Escape');
  await page.clock.resume();

  const contactStep = Math.round(0.5 * 120);
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');
  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=grandma&id=grandmaTrolleyRide&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `grandma:grandmaTrolleyRide:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      await scrub(contactStep);
      await expect(frame).toHaveAttribute('data-sprite', 'grandmaTrolleyRide-1');
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 18 damage`).toBe(maxHp - 18);
      if (outcome === 'block') expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
      if (outcome !== 'block') {
        await scrub(contactStep);
        await page.screenshot({ path: path.join(shots, `trolley-ride-viewer-${outcome}-side-${side}-1366x768-ru.png`) });
      }
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('grandmaTrolleyRide');
  expect(errors).toEqual([]);
});

test('Trolley Ride stays framed across required viewports, rotation, English HUD and 200% zoom (#1137)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' }, { locale: 'ru' });
  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [index, [width, height]] of sizes.entries()) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    if (index > 0) {
      await page.keyboard.press('Escape');
      await page.locator('#pause-restart').click();
      await page.clock.runFor(1800);
      await waitPhase(page, 'fighting');
      await arena(page).focus();
    }
    await keyboardTrolley(page, 'p1');
    await actionBecomes(page, 'player', 'grandmaTrolleyRide');
    expect(await waitTrolley(page, 'player', value => value.startsWith('cart@ride:'), 120)).toBe(true);
    for (let i = 0; i < 120 && await attr(page, 'worker-reaction') !== 'down'; i++) await page.clock.runFor(8);
    await shot(page, `trolley-ride-contact-${width}x${height}-game-camera-ru.png`);
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena canvas box exists`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await actionClears(page, 'player');
    await page.clock.runFor(120);
  }
  // English HUD copy on the active ride.
  await page.setViewportSize({ width: 1366, height: 768 });
  const en = await page.context().newPage();
  await en.setViewportSize({ width: 1366, height: 768 });
  en.on('pageerror', error => errors.push(error.message));
  await loadStand(en, { p1: 'grandma', p2: 'boxer' }, { locale: 'en' });
  await keyboardTrolley(en, 'p1');
  await actionBecomes(en, 'player', 'grandmaTrolleyRide');
  await expect(en.locator('#player-technique')).toContainText('TROLLEY RIDE');
  expect(await waitTrolley(en, 'player', value => value.startsWith('cart@ride:'), 120)).toBe(true);
  await expect(en.locator('#arena')).toHaveAttribute('data-camera', 'on');
  await en.screenshot({ path: path.join(shots, 'trolley-ride-contact-game-camera-1366x768-en.png') });
  await en.close();
  // 200% browser zoom on the desktop capture: 683×384 CSS viewport keeps the ride framed.
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await keyboardTrolley(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyRide');
  expect(await waitTrolley(page, 'player', value => value.startsWith('cart@ride:'), 120)).toBe(true);
  await shot(page, 'trolley-ride-contact-683x384-200pct-zoom-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('mobile touch panel runs Forward → Forward + Lead Kick with real fingers at the game camera and rotation (#1137)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('grandma');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  const control = (inputName: string) => page.locator(`.touch-controls [data-input="${inputName}"]`);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (inputName: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(inputName).boundingBox();
    expect(target, `${inputName} touch control has a box`).not.toBeNull();
    expect(target!.width, `${inputName} touch width >= 44 px`).toBeGreaterThanOrEqual(44);
    expect(target!.height, `${inputName} touch height >= 44 px`).toBeGreaterThanOrEqual(44);
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const touchChord = async (fwdId: number, kickId: number) => {
    const forward = await center('right', fwdId), kick = await center('leadKick', kickId);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [kick] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const hp0 = await hpNow(page, 'worker');
  await touchChord(1, 2);
  await actionBecomes(page, 'player', 'grandmaTrolleyRide');
  expect(await waitTrolley(page, 'player', value => value.startsWith('cart@ride:'), 120)).toBe(true);
  await shot(page, 'trolley-ride-touch-active-360x800-game-camera-ru.png');
  for (let i = 0; i < 140 && await hpNow(page, 'worker') === hp0; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 18);
  expect(await attr(page, 'worker-reaction')).toBe('down');
  await actionClears(page, 'player');
  await page.clock.runFor(160);
  // Rotate the already-open fight to 390×844 and repeat the chord with fresh fingers.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  const hp1 = await hpNow(page, 'worker');
  await touchChord(11, 12);
  await actionBecomes(page, 'player', 'grandmaTrolleyRide');
  expect(await waitTrolley(page, 'player', value => value.startsWith('cart@ride:'), 120)).toBe(true);
  for (let i = 0; i < 140 && await hpNow(page, 'worker') === hp1; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'worker')).toBe(hp1 - 18);
  await shot(page, 'trolley-ride-touch-390x844-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

/** Drives a live keyboard Boxer against the production CPU Grandma to a Trolley Ride tell, low guard and answer. */
async function driveCpuTrolley(page: Page, capture?: (stage: 'tell' | 'block' | 'answer') => Promise<void>): Promise<{ sawTrolley: boolean; blocked: boolean; answered: boolean; answerDuringRecovery: boolean; sawAlternative: boolean }> {
  let sawTrolley = false, blocked = false, answered = false, answerDuringRecovery = false, sawAlternative = false;
  let capturedTell = false, capturedBlock = false, pressedInRecovery = false, guardAtTrolley = 100;
  const initialHp = await hpNow(page, 'worker');
  const down = new Set<string>();
  const set = async (key: string, want: boolean): Promise<void> => {
    if (want && !down.has(key)) { await page.keyboard.down(key); down.add(key); }
    if (!want && down.has(key)) { await page.keyboard.up(key); down.delete(key); }
  };
  const clear = async (): Promise<void> => { for (const key of [...down]) await set(key, false); };
  for (let tick = 0; tick < 2400 && !answered; tick++) {
    const snap = await arena(page).evaluate(el => ({
      phase: el.dataset.phase ?? '', px: Number(el.dataset.playerX ?? 0), wx: Number(el.dataset.workerX ?? 0),
      pAction: el.dataset.playerAction ?? '', wAction: el.dataset.workerAction ?? '',
      pStop: Number(el.dataset.playerStop ?? 0), pReaction: el.dataset.playerReaction ?? '',
      pGuard: Number(el.dataset.playerGuard ?? 100),
      wTrolley: el.dataset.workerTrolley ?? '', wCel: el.dataset.workerCel ?? '',
      wSpecialPause: Number(el.dataset.workerSpecialPause ?? 0),
      wHp: Number(document.querySelector('#worker-health')?.getAttribute('aria-valuenow') ?? 0),
    }));
    if (snap.phase !== 'fighting') break;
    const gapNow = Math.abs(snap.wx - snap.px);
    const playerLeft = snap.px < snap.wx;
    if (!sawTrolley) {
      if (snap.wAction === 'grandmaTrolleyRide') {
        sawTrolley = true;
        guardAtTrolley = snap.pGuard;
      } else {
        if (snap.wAction && snap.wAction !== 'grandmaTicket' && snap.wAction !== 'grandmaQueue') sawAlternative = true;
        if (snap.wAction !== '') {
          // Hold the standing guard through other specials, then release to trigger the committed ride band.
          await clear();
          if (snap.pReaction === '' && snap.pStop === 0) await set('KeyL', true);
        } else if (snap.wSpecialPause > 0.02) {
          await clear();
          await set('KeyL', true);
        } else {
          await clear();
          if (gapNow < 430) await set(playerLeft ? 'KeyA' : 'KeyD', true);
          else if (gapNow > 760) await set(playerLeft ? 'KeyD' : 'KeyA', true);
          else await set(playerLeft ? 'KeyA' : 'KeyD', true);
        }
      }
    } else if (!blocked) {
      await clear();
      await set('KeyS', true);
      await set('KeyL', true);
      if (snap.pReaction === 'guard' || snap.pGuard < guardAtTrolley - 0.5) blocked = true;
    } else if (!answered) {
      await clear();
      const canAct = snap.pAction === '' && snap.pReaction === '' && snap.pStop === 0;
      if (canAct && snap.wAction === 'grandmaTrolleyRide' && snap.wCel === 'recovery') {
        pressedInRecovery = true;
        await set('KeyM', true);
        await page.clock.runFor(20);
        await set('KeyM', false);
      }
    }
    await page.clock.runFor(20);
    const wTrolley = await attr(page, 'worker-trolley');
    if (sawTrolley && !capturedTell && wTrolley.startsWith('cart@mount:')) {
      capturedTell = true;
      await capture?.('tell');
    }
    if (sawTrolley && !capturedBlock && (await attr(page, 'player-reaction')) === 'guard') {
      capturedBlock = true;
      blocked = true;
      await capture?.('block');
    }
    if (sawTrolley && blocked && await hpNow(page, 'worker') < initialHp) {
      answered = true;
      answerDuringRecovery = pressedInRecovery;
      await capture?.('answer');
    }
    if (answered && !sawAlternative) {
      // Keep a readable guard up and observe the denied special fall through to ordinary moves.
      await clear();
      await set('KeyL', true);
      for (let i = 0; i < 260 && !sawAlternative; i++) {
        await page.clock.runFor(20);
        const kind = await attr(page, 'worker-action');
        if (kind && kind !== 'grandmaTrolleyRide') sawAlternative = true;
        else if (kind === 'grandmaTrolleyRide') {
          // Trolley is still available here, so wait for its pause and try the ordinary route later.
          await page.clock.runFor(40);
        }
      }
      break;
    }
  }
  await clear();
  return { sawTrolley, blocked, answered, answerDuringRecovery, sawAlternative };
}

test('public Story queue at mfc-queue: live player sees the named CPU Trolley Ride tell and answers on both profiles (#1137)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on desktop');
  test.setTimeout(420_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  for (const difficulty of ['warmup', 'street'] as const) {
    await page.addInitScript(({ diff }) => {
      localStorage.setItem('mu-boxer.settings', JSON.stringify({
        version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
        dev: { showHitboxes: false, combatCameraEnabled: true },
        controls: { keyboard: { p1: { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] }, p2: { left: ['ArrowLeft'], right: ['ArrowRight'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] } } },
      }));
      localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'queue' }));
    }, { diff: difficulty });
    await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
    await page.goto(`${origin}/game.html?renderScale=0.5`);
    await page.clock.pauseAt(new Date('2026-12-24T10:30:00Z'));
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
    await page.locator('#continue').click();
    const scene = page.locator('#game-scene');
    await expect(scene).toHaveAttribute('data-scene', 'queue');
    await expect(scene).toHaveAttribute('data-load', 'ready');
    await skipIntro(page);
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
    await expect(page.locator('body')).toHaveAttribute('data-stage', 'queue');
    await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-queue', { timeout: 30_000 });
    await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await waitPhase(page, 'fighting');
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await arena(page).focus();
    const result = await driveCpuTrolley(page, async stage => {
      const filename = `trolley-ride-story-queue-cpu-${difficulty}-${stage}-1366x768-ru.png`;
      await page.screenshot({ path: path.join(shots, filename) });
    });
    expect(result.sawTrolley, `${difficulty}: named CPU starts Trolley Ride at mfc-queue`).toBe(true);
    expect(result.blocked, `${difficulty}: the live player low guard answers the low trip`).toBe(true);
    expect(result.answered, `${difficulty}: the live player lands a normal answer in the step-off recovery`).toBe(true);
    expect(result.answerDuringRecovery, `${difficulty}: the answer lands inside the step-off recovery`).toBe(true);
    expect(result.sawAlternative, `${difficulty}: the CPU also uses legal alternatives on the live route`).toBe(true);
    expect(errors).toEqual([]);
  }
});

test('Free Practice offers Trolley Ride for the human trainee and the named CPU dummy in both roles (#1137)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Free Practice route');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { camera: false });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.5`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  const setup = page.locator('#practice-free-setup');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=boxer]').click();
  await runTo(() => freeAttr('player'), 'boxer');
  await setup.locator('[data-dummy=grandma]').click();
  await runTo(() => freeAttr('dummy'), 'grandma');
  await setup.locator('[data-mode=cpu]').click();
  await runTo(() => freeAttr('dummy-mode'), 'cpu');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-player', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'grandma');
  await arena(page).focus();
  const cpuResult = await driveCpuTrolley(page, async stage => {
    const filename = `trolley-ride-free-practice-cpu-${stage}-1366x768-ru.png`;
    await page.screenshot({ path: path.join(shots, filename) });
  });
  expect(cpuResult.sawTrolley, 'the active Free Practice CPU dummy runs the named grandma Trolley Ride policy').toBe(true);
  expect(cpuResult.blocked, 'the Free Practice low guard blocks the CPU trolley').toBe(true);
  expect(cpuResult.answered, 'the Free Practice trainee answers the CPU trolley in recovery').toBe(true);
  // Human trainee chord works in Free Practice too.
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=grandma]').click();
  await runTo(() => freeAttr('player'), 'grandma');
  await setup.locator('[data-dummy=boxer]').click();
  await runTo(() => freeAttr('dummy'), 'boxer');
  await setup.locator('[data-mode=idle]').click();
  await runTo(() => freeAttr('dummy-mode'), 'idle');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  await keyboardTrolley(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyRide');
  expect(await waitTrolley(page, 'player', value => value.startsWith('cart@ride:'), 120)).toBe(true);
  await page.screenshot({ path: path.join(shots, 'trolley-ride-free-practice-human-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});
