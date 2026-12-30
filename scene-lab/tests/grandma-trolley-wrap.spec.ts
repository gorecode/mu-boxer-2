import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { pinRoundSeed } from './round-seed.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { grandmaPacing } from '../src/fight/grandma-brain.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Grandma's Trolley Wrap (#1138): the pinned specials-v2 push and catch art on
 * the shared owned tartan trolley of Trolley Ride on the real hosts at the game
 * camera — keyboard, API-emulated pad and real CDP touch Back → Forward + Heavy
 * in both seats and bearings, visible startup/action/recovery and control
 * return, one low blockable outbound trip, full off-screen exit and same-bearing
 * re-entry, harmless return, catch near the moving owner, interruption before
 * release, shared busy gate for both trolley moves, live moment continuation
 * during off-screen transit, Animation Viewer and pause guide, required
 * viewports/rotation/English HUD/200% zoom, and the named production `grandma`
 * CPU live on both Story difficulty profiles and active Free Practice.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1138');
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

const settings = (page: Page, options: { locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street'; p1?: typeof P1_KEYS; camera?: boolean } = {}): Promise<void> =>
  page.addInitScript(({ locale, difficulty, p1, p2, camera }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: camera },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', difficulty: options.difficulty ?? 'street', p1: options.p1 ?? P1_KEYS, p2: P2_KEYS, camera: options.camera ?? true }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 120 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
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

async function settleNeutral(page: Page, ms = 300): Promise<void> {
  await page.clock.runFor(ms);
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 8): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 260; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(60);
      if (Math.abs(await gap(page) - target) <= tolerance + 6) {
        await settleNeutral(page);
        return gap(page);
      }
      continue;
    }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(24);
    await page.keyboard.up(key);
    await page.clock.runFor(40);
  }
  await settleNeutral(page);
  const g = await gap(page);
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 18);
  return g;
}

async function seatFacing(page: Page, seat: 'p1' | 'p2'): Promise<1 | -1> {
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  const raw = await attr(page, `${meSlot}-facing`);
  if (raw) return Number(raw) > 0 ? 1 : -1;
  return Number(await attr(page, `${otherSlot}-x`)) >= Number(await attr(page, `${meSlot}-x`)) ? 1 : -1;
}

async function tap(page: Page, key: string, down = 40, after = 40): Promise<void> {
  await page.keyboard.down(key);
  await page.clock.runFor(down);
  await page.keyboard.up(key);
  await page.clock.runFor(after);
}

/** Real keyboard relative Back → Forward + Heavy on the chosen human seat. */
async function keyboardWrap(page: Page, seat: 'p1' | 'p2' = 'p1'): Promise<void> {
  const facing = await seatFacing(page, seat);
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const heavyKey = seat === 'p1' ? 'KeyK' : 'Digit2';
  await tap(page, backKey, 40, 40);
  await tap(page, fwdKey, 40, 30);
  await page.keyboard.down(heavyKey);
  await page.clock.runFor(30);
  await page.keyboard.up(heavyKey);
}

/** Real keyboard relative Back → Forward + Light. */
async function keyboardTicket(page: Page, seat: 'p1' | 'p2' = 'p1'): Promise<void> {
  const facing = await seatFacing(page, seat);
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const lightKey = seat === 'p1' ? 'KeyJ' : 'Digit1';
  await tap(page, backKey, 40, 40);
  await tap(page, fwdKey, 40, 30);
  await page.keyboard.down(lightKey);
  await page.clock.runFor(30);
  await page.keyboard.up(lightKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 110; i++) {
    if ((await attr(page, `${seat}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 260 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

interface RouteSnap { phase: string; x: number; time: number; contacted: boolean }
function parseRoute(value: string): RouteSnap | null {
  const match = /^(\w+)@(-?[\d.]+):([\d.]+):([01])$/.exec(value);
  if (!match) return null;
  return { phase: match[1]!, x: Number(match[2]), time: Number(match[3]), contacted: match[4] === '1' };
}
const routeOf = async (page: Page, seat: 'player' | 'worker'): Promise<RouteSnap | null> => parseRoute(await attr(page, `${seat}-trolley-wrap`));

async function waitRoute(page: Page, seat: 'player' | 'worker', predicate: (route: RouteSnap) => boolean, maxSteps = 500): Promise<RouteSnap> {
  for (let i = 0; i < maxSteps; i++) {
    const route = await routeOf(page, seat);
    if (route && predicate(route)) return route;
    await page.clock.runFor(4);
  }
  throw new Error(`route condition never held (${seat}: ${await attr(page, `${seat}-trolley-wrap`)})`);
}

async function waitRouteClears(page: Page, seat: 'player' | 'worker', maxSteps = 800): Promise<void> {
  for (let i = 0; i < maxSteps && (await routeOf(page, seat)) !== null; i++) await page.clock.runFor(8);
  expect(await attr(page, `${seat}-trolley-wrap`)).toBe('');
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 700): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

async function shot(page: Page, name: string): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots(), name) });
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
  for (let i = 0; i < 160; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

test.beforeAll(() => {
});

test('DEV stand at game camera: P1 Grandma keyboard Back → Forward + Heavy pushes the shared cart through startup, one low knockdown trip, off-screen transit, return, catch and control return (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and game-camera evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  await positionAtGap(page, 620, 'p1');
  const tuning = combatData.projectile.trolleyWrap;
  expect(await attr(page, 'player-trolley-slot')).toBe('ready');
  expect(await attr(page, 'player-trolley-wrap')).toBe('');
  const hp0 = await hpNow(page, 'worker');
  const p1x = Number(await attr(page, 'player-x')), workerX = Number(await attr(page, 'worker-x'));

  await keyboardWrap(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
  await expect(page.locator('#player-technique')).toContainText('ТЕЛЕЖКА КРУГОМ');
  expect(await attr(page, 'player-trolley-slot')).toBe('busy');
  expect(await routeOf(page, 'player')).toBeNull();
  expect(await attr(page, 'player-trolley')).toContain('cart@free:');
  expect(await attr(page, 'player-cel')).toBe('windup');
  await shot(page, 'wrap-push-windup-1366x768-ru.png');

  // Release boundary: the same owned tartan cart starts its independent outbound leg while the push finishes.
  await waitRoute(page, 'player', route => route.phase === 'outbound', 200);
  expect(await attr(page, 'player-cel')).toBe('recovery');
  expect(await hpNow(page, 'worker')).toBe(hp0);
  await shotWhen(page, async () => (await attr(page, 'player-trolley-wrap')).startsWith('outbound@') && Number((await routeOf(page, 'player'))?.x ?? 0) > p1x + 150, 'wrap-outbound-push-1366x768-ru.png');

  // The push itself ends after its short recovery; control returns while the cart still travels.
  await actionClears(page, 'player');
  expect(await routeOf(page, 'player'), 'the independent cart continues after push recovery').not.toBeNull();
  expect(await attr(page, 'player-trolley-slot')).toBe('busy');

  // One low trip: -18 HP, ordinary down reaction and finite wake-up.
  for (let i = 0; i < 200 && await hpNow(page, 'worker') === hp0; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'worker'), 'one clean low outbound trip deals 18 HP').toBe(hp0 - 18);
  expect(await attr(page, 'worker-reaction')).toBe('down');
  expect(await attr(page, 'player-contacts'), 'the push cels own no melee hit zone; the cart owns the contact').toBe('');
  await shot(page, 'wrap-contact-knockdown-1366x768-ru.png');

  // Full off-screen exit on the same bearing, readable transit delay, re-entry from the opposite edge.
  const exit = await waitRoute(page, 'player', route => route.phase === 'transit');
  expect(exit.x - tuning.cartBehind, 'the whole cart is beyond the far right screen edge').toBeGreaterThanOrEqual(combatData.arena.width - 0.11);
  expect(exit.contacted).toBe(true);
  const transitStartedAt = Number(await attr(page, 'time'));
  const entry = await waitRoute(page, 'player', route => route.phase === 'return');
  const entryStartX = entry.x - tuning.returnSpeed * entry.time;
  expect(Math.abs(entryStartX + tuning.cartAhead), 'the cart re-enters fully off-screen from the opposite left edge').toBeLessThan(4);
  const returnStartedAt = Number(await attr(page, 'time'));
  expect(returnStartedAt - transitStartedAt, 'the off-screen transit holds a readable delay').toBeGreaterThanOrEqual(tuning.transitDelay - 0.03);
  await shotWhen(page, async () => (await routeOf(page, 'player'))?.phase === 'return' && ((await routeOf(page, 'player'))?.x ?? -1) > 0, 'wrap-return-reentry-1366x768-ru.png');
  expect(await hpNow(page, 'worker'), 'the returning cart passes harmlessly through the target').toBe(hp0 - 18);

  // Catch near the owner: pinned catch-ready drawing then the completed catch, slot released.
  await waitRoute(page, 'player', route => route.phase === 'catch');
  expect(await attr(page, 'player-trolley-catch')).toBe('2');
  await shot(page, 'wrap-catch-ready-1366x768-ru.png');
  await waitRoute(page, 'player', route => route.time > tuning.catchPrep + 0.01);
  expect(['1', '2']).toContain(await attr(page, 'player-trolley-catch'));
  await waitRouteClears(page, 'player');
  expect(await attr(page, 'player-trolley-catch')).toBe('');
  expect(await attr(page, 'player-trolley-slot'), 'the shared trolley returns ready').toBe('ready');
  expect(await attr(page, 'player-trolley')).toBe('');
  expect(await hpNow(page, 'worker'), 'the harmless return adds no further damage').toBe(hp0 - 18);
  for (let i = 0; i < 320 && (await attr(page, 'worker-reaction')) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-reaction'), 'the ordinary knockdown wake-up finishes').toBe('');
  expect(Number(await attr(page, 'player-x'))).toBeGreaterThan(p1x);
  expect(Number(await attr(page, 'worker-x'))).toBeGreaterThan(workerX);
  await page.clock.runFor(120);
  await shot(page, 'wrap-aftermath-slot-ready-1366x768-ru.png');
  expect(errors).toEqual([]);
});

test('DEV stand keyboard keeps priority and refused chords, and the busy shared cart disables both Trolley Wrap and Trolley Ride (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard routes');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await positionAtGap(page, 620, 'p1');

  // Plain Heavy keeps the standing double palm.
  await tap(page, 'KeyK', 30, 0);
  await actionBecomes(page, 'player', 'grandmaDoublePalm');
  await actionClears(page, 'player');
  await page.clock.runFor(120);

  // Held Down + Heavy keeps the crouching heavy palm, not Trolley Wrap.
  await page.keyboard.down('KeyS'); await page.clock.runFor(60);
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'grandmaLowRise');
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  await page.clock.runFor(120);

  // Held guard refuses the chord and does not buffer it.
  await page.keyboard.down('KeyL'); await page.clock.runFor(60);
  await keyboardWrap(page, 'p1');
  await page.clock.runFor(100);
  expect(await attr(page, 'player-action')).not.toBe('grandmaTrolleyWrap');
  await page.keyboard.up('KeyL');
  await page.clock.runFor(80);
  await tap(page, 'KeyK', 30, 0);
  await actionBecomes(page, 'player', 'grandmaDoublePalm');
  await actionClears(page, 'player');
  await page.clock.runFor(120);

  // Existing relative special histories remain intact beside the new chord.
  await keyboardTicket(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTicket');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  await tap(page, 'KeyD', 40, 40); await tap(page, 'KeyD', 40, 30);
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'grandmaQueue');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  await tap(page, 'KeyD', 40, 40); await tap(page, 'KeyA', 40, 40);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  await tap(page, 'KeyD', 40, 40); await tap(page, 'KeyA', 40, 30);
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'grandmaStoolBackflip');
  await actionClears(page, 'player');
  await page.clock.runFor(900);
  await tap(page, 'KeyD', 40, 40); await tap(page, 'KeyD', 40, 30);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'grandmaTrolleyRide');
  await actionClears(page, 'player');
  await page.clock.runFor(120);

  // Start Wrap, then prove the shared busy slot refuses both trolley moves until the cart is caught.
  await keyboardWrap(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-trolley-slot')).toBe('busy');
  expect(await routeOf(page, 'player'), 'the cart is still travelling').not.toBeNull();
  const wrapX0 = await attr(page, 'player-trolley-wrap');
  await keyboardWrap(page, 'p1');
  await page.clock.runFor(100);
  expect(await attr(page, 'player-action'), 'busy trolley refuses another Wrap').toBe('');
  await tap(page, 'KeyD', 40, 40); await tap(page, 'KeyD', 40, 30);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await page.clock.runFor(100);
  expect(await attr(page, 'player-action'), 'busy trolley refuses Trolley Ride too').toBe('');
  expect(await attr(page, 'player-trolley-wrap')).not.toBe(wrapX0);
  await waitRouteClears(page, 'player');
  expect(await attr(page, 'player-trolley-slot')).toBe('ready');
  for (let i = 0; i < 260 && (await attr(page, 'worker-reaction')) !== ''; i++) await page.clock.runFor(16);
  await keyboardWrap(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
  await waitRoute(page, 'player', route => route.phase === 'outbound');
  await page.screenshot({ path: path.join(shots(), 'wrap-busy-release-fresh-chord-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('API-emulated standard pad Back → Forward + Heavy pushes Trolley Wrap and lands the low trip (#1138)', async ({ page }, info) => {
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
  await positionAtGap(page, 620, 'p1');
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
  // D-pad left (14) Back, D-pad right (15) Forward, Heavy button 2.
  await padButton(14, true); await page.clock.runFor(40); await padButton(14, false); await page.clock.runFor(40);
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(30);
  await padButton(2, true); await page.clock.runFor(30); await padButton(2, false);
  await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
  await waitRoute(page, 'player', route => route.phase === 'outbound');
  for (let i = 0; i < 200 && await hpNow(page, 'worker') === hp0; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 18);
  expect(await attr(page, 'worker-reaction')).toBe('down');
  await shot(page, 'wrap-pad-contact-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('public Versus two-human P2 Grandma facing left trips P1, low guard holds it, interruption cancels before release, the moving owner catches the cart, and busy disables both trolley moves (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public Versus keyboard routes');
  test.setTimeout(360_000);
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
  await positionAtGap(page, 620, 'p2');

  const tuning = combatData.projectile.trolleyWrap;
  const hpP0 = await hpNow(page, 'player');
  const px0 = Number(await attr(page, 'player-x'));
  await keyboardWrap(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaTrolleyWrap');
  expect(await attr(page, 'worker-trolley-slot')).toBe('busy');
  await waitRoute(page, 'worker', route => route.phase === 'outbound');
  await shot(page, 'wrap-versus-p2-facing-left-startup-1366x768-ru.png');
  for (let i = 0; i < 220 && await hpNow(page, 'player') === hpP0; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'player'), 'P2 human Grandma clean low trip deals 18 to P1').toBe(hpP0 - 18);
  expect(await attr(page, 'player-reaction')).toBe('down');
  await shot(page, 'wrap-versus-p2-facing-left-contact-1366x768-ru.png');
  await actionClears(page, 'worker');
  expect(await attr(page, 'worker-trolley-slot')).toBe('busy');

  // Control returns after the push: P2 walks left while the independent cart waits off-screen and returns.
  const wxBefore = Number(await attr(page, 'worker-x'));
  await waitRoute(page, 'worker', route => route.phase === 'transit');
  const exit = await routeOf(page, 'worker');
  expect(exit!.x + tuning.cartBehind, 'leftward outbound cart exits fully past the left screen edge').toBeLessThanOrEqual(0.11);
  await page.keyboard.down('ArrowLeft');
  await page.clock.runFor(110);
  await page.keyboard.up('ArrowLeft');
  expect(Number(await attr(page, 'worker-x')), 'P2 moves under player control during the cart route').toBeLessThan(wxBefore - 15);
  const entry = await waitRoute(page, 'worker', route => route.phase === 'return');
  const entryStartX = entry.x + tuning.returnSpeed * entry.time;
  expect(Math.abs(entryStartX - (combatData.arena.width + tuning.cartAhead)), 'leftward return re-enters from the opposite right edge').toBeLessThan(4);
  const catchStart = await waitRoute(page, 'worker', route => route.phase === 'catch');
  const ownerX = Number(await attr(page, 'worker-x')), ownerFacing = await seatFacing(page, 'p2');
  expect(Math.abs(catchStart.x - (ownerX + ownerFacing * tuning.parkAhead)), 'catch point follows the moving owner front socket').toBeLessThan(0.11);
  await shotWhen(page, async () => (await routeOf(page, 'worker'))?.phase === 'catch' && (await attr(page, 'worker-trolley-catch')) === '2', 'wrap-versus-catch-moving-owner-1366x768-ru.png');
  await waitRouteClears(page, 'worker');
  expect(await attr(page, 'worker-trolley-slot')).toBe('ready');
  for (let i = 0; i < 320 && (await attr(page, 'player-reaction')) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, 'player-reaction'), 'P1 finishes the ordinary knockdown wake-up').toBe('');
  const cleanPush = Math.abs(Number(await attr(page, 'player-x')) - px0);
  expect(cleanPush, 'clean low trip push is visible').toBeGreaterThan(15);

  // A held crouching low guard holds the low band with no HP damage and the smaller guard push.
  await positionAtGap(page, 560, 'p2');
  const guardNow = async (): Promise<number> => Number(await page.locator('#player-guard').getAttribute('aria-valuenow'));
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyL');
  await page.clock.runFor(80);
  const hpGuard0 = await hpNow(page, 'player'), pxGuard0 = Number(await attr(page, 'player-x')), guard0 = await guardNow();
  await keyboardWrap(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaTrolleyWrap');
  let blocked = false;
  for (let i = 0; i < 220 && !blocked; i++) {
    blocked = await guardNow() < guard0 || await attr(page, 'player-reaction') === 'guard';
    if (!blocked) await page.clock.runFor(8);
  }
  expect(blocked, 'the crouching low guard holds the low trolley contact').toBe(true);
  await shot(page, 'wrap-versus-p2-low-guard-block-1366x768-ru.png');
  for (let i = 0; i < 24 && Math.abs(Number(await attr(page, 'player-x')) - pxGuard0) <= 2; i++) await page.clock.runFor(8);
  await page.keyboard.up('KeyS');
  await page.keyboard.up('KeyL');
  await actionClears(page, 'worker');
  expect(await hpNow(page, 'player'), 'the low guard takes no health damage').toBe(hpGuard0);
  const guardPush = Math.abs(Number(await attr(page, 'player-x')) - pxGuard0);
  expect(guardPush).toBeGreaterThan(2);
  expect(guardPush).toBeLessThan(cleanPush - 2);
  expect(await routeOf(page, 'worker'), 'hit or guard never cuts the route short').not.toBeNull();

  // Busy slot disables both trolley moves from the other seat until the cart returns.
  await keyboardWrap(page, 'p2');
  await page.clock.runFor(100);
  expect(await attr(page, 'worker-action'), 'busy slot refuses Wrap while the route is returning').toBe('');
  await tap(page, 'ArrowLeft', 40, 40); await tap(page, 'ArrowLeft', 40, 30);
  await page.keyboard.down('Digit3'); await page.clock.runFor(30); await page.keyboard.up('Digit3');
  await page.clock.runFor(100);
  expect(await attr(page, 'worker-action'), 'busy slot refuses Trolley Ride while the route is returning').toBe('');
  await waitRouteClears(page, 'worker');
  expect(await attr(page, 'worker-trolley-slot')).toBe('ready');

  // Interruption before release: P1 quick jab cancels P2's push, no cart spawns and the slot returns ready.
  await positionAtGap(page, 260, 'p2');
  const hpInterrupt = await hpNow(page, 'player');
  await keyboardWrap(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaTrolleyWrap');
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  let interrupted = false;
  for (let i = 0; i < 100; i++) {
    if (await attr(page, 'worker-action') === '' && await routeOf(page, 'worker') === null) { interrupted = true; break; }
    await page.clock.runFor(8);
  }
  expect(interrupted, 'the Boxer jab interrupts the push before release and clears the staged cart').toBe(true);
  expect(await routeOf(page, 'worker'), 'interrupted push spawns no independent route').toBeNull();
  expect(await attr(page, 'worker-trolley-slot'), 'the shared trolley slot returns ready after the abort').toBe('ready');
  expect(await attr(page, 'worker-trolley')).toBe('');
  expect(await hpNow(page, 'player'), 'the interrupted wrap never lands').toBe(hpInterrupt);
  await page.clock.runFor(360);
  await shot(page, 'wrap-versus-interrupted-prelaunch-1366x768-ru.png');

  // A fresh chord works after the interruption and after the earlier return.
  await positionAtGap(page, 560, 'p2');
  await keyboardWrap(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaTrolleyWrap');
  await waitRoute(page, 'worker', route => route.phase === 'outbound');
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Trolley Wrap and stage hit, low guard block and whiff in both facings (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Тележка кругом' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('K');
  await row.click();
  await expect(page.locator('#guide-name')).toHaveText('Тележка кругом');
  await expect(page.locator('#guide-use')).toContainText('тележк');
  await expect(page.locator('#guide-risk')).toContainText('Heavy');
  await page.clock.runFor(260);
  await page.screenshot({ path: path.join(shots(), 'wrap-guide-row-1366x768-ru.png') });
  await page.keyboard.press('Escape');
  await page.clock.resume();

  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');
  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=grandma&id=grandmaTrolleyWrap&out=${outcome}&side=${side}&zoom=1`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `grandma:grandmaTrolleyWrap:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      await scrub(12);
      await expect(frame).toHaveAttribute('data-sprite', 'grandmaTrolleyWrap-0');
      await page.screenshot({ path: path.join(shots(), `wrap-viewer-windup-${outcome}-side-${side}-1366x768-ru.png`) });
      await scrub(24);
      await expect(frame).toHaveAttribute('data-sprite', 'grandmaTrolleyWrap-1');
      await scrub(48);
      await page.screenshot({ path: path.join(shots(), `wrap-viewer-route-${outcome}-side-${side}-1366x768-ru.png`) });
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 18 damage`).toBe(maxHp - 18);
      if (outcome === 'block') expect(hp, `viewer low guard block side=${side} keeps HP`).toBe(maxHp);
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('grandmaTrolleyWrap');
  expect(errors).toEqual([]);
});

test('Trolley Wrap stays framed across required viewports, rotation, English HUD and 200% zoom (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence');
  test.setTimeout(420_000);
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
    await keyboardWrap(page, 'p1');
    await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
    await waitRoute(page, 'player', route => route.phase === 'outbound');
    for (let i = 0; i < 220 && await attr(page, 'worker-reaction') !== 'down'; i++) await page.clock.runFor(8);
    expect(await attr(page, 'worker-reaction')).toBe('down');
    await shot(page, `wrap-contact-${width}x${height}-game-camera-ru.png`);
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena canvas box exists`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await actionClears(page, 'player');
    await page.clock.runFor(120);
  }

  // English HUD copy during the active push and cart route.
  await page.setViewportSize({ width: 1366, height: 768 });
  const en = await page.context().newPage();
  await en.setViewportSize({ width: 1366, height: 768 });
  en.on('pageerror', error => errors.push(error.message));
  await loadStand(en, { p1: 'grandma', p2: 'boxer' }, { locale: 'en' });
  await keyboardWrap(en, 'p1');
  await actionBecomes(en, 'player', 'grandmaTrolleyWrap');
  await expect(en.locator('#player-technique')).toContainText('TROLLEY WRAP');
  await waitRoute(en, 'player', route => route.phase === 'outbound');
  for (let i = 0; i < 220 && await attr(en, 'worker-reaction') !== 'down'; i++) await en.clock.runFor(8);
  await expect(en.locator('#arena')).toHaveAttribute('data-camera', 'on');
  await en.screenshot({ path: path.join(shots(), 'wrap-contact-game-camera-1366x768-en.png') });
  await en.close();

  // 200% browser-zoom equivalent of the desktop capture.
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await waitPhase(page, 'fighting');
  await arena(page).focus();
  await keyboardWrap(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
  await waitRoute(page, 'player', route => route.phase === 'outbound');
  for (let i = 0; i < 220 && await attr(page, 'worker-reaction') !== 'down'; i++) await page.clock.runFor(8);
  await shot(page, 'wrap-contact-683x384-200pct-zoom-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('mobile touch panel runs Back → Forward + Heavy with real fingers at the game camera and after rotation (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(240_000);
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
  const touchChord = async (idBase: number) => {
    const facing = Number(await attr(page, 'player-facing'));
    const forward = await center(facing === -1 ? 'left' : 'right', idBase);
    const back = await center(facing === -1 ? 'right' : 'left', idBase + 1);
    const heavy = await center('heavy', idBase + 2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [back] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [heavy] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  const hp0 = await hpNow(page, 'worker');
  await touchChord(300);
  await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
  await waitRoute(page, 'player', route => route.phase === 'outbound');
  await shotWhen(page, async () => await attr(page, 'worker-reaction') === 'down', 'wrap-touch-active-360x800-game-camera-ru.png');
  expect(await hpNow(page, 'worker')).toBe(hp0 - 18);
  await actionClears(page, 'player');
  await waitRouteClears(page, 'player');
  await page.clock.runFor(80);

  // Rotate/resize the already-open touch screen to 390×844 and repeat with fresh fingers.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  for (let i = 0; i < 260 && (await attr(page, 'worker-reaction')) !== ''; i++) await page.clock.runFor(16);
  const hp1 = await hpNow(page, 'worker');
  await touchChord(600);
  await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
  await waitRoute(page, 'player', route => route.phase === 'outbound');
  await shotWhen(page, async () => await attr(page, 'worker-reaction') === 'down', 'wrap-touch-390x844-game-camera-ru.png');
  expect(await hpNow(page, 'worker')).toBe(hp1 - 18);
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});


interface CpuWrapResult {
  sawWrap: boolean; tellMs: number; blocked: boolean; hpAtWrap: number; hpAfterBlock: number;
  postCastIdleMs: number; playerActionDuringWindow: boolean; sawAlternative: boolean;
  sawTicket: boolean; nextActionKind: string; wrapDuringBusy: number;
}

/**
 * Drives a live P1 Boxer against the production CPU Grandma with real keys:
 * keeps an unguarded standstill in the grounded Wrap band whenever the shared
 * special pause is open, repositions during the pause, records the push tell
 * and route release, holds the crouching low guard through the outbound cart
 * contact, then starts a legal normal move inside the post-cast recovery window.
 */
async function driveCpuWrap(page: Page, options: {
  maxTicks?: number;
  onShot?: (stage: 'windup' | 'outbound' | 'block' | 'after') => Promise<void>;
} = {}): Promise<CpuWrapResult> {
  const keys = new Set<string>();
  let elapsedMs = 0;
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !keys.has(key)) { await page.keyboard.down(key); keys.add(key); }
    if (!down && keys.has(key)) { await page.keyboard.up(key); keys.delete(key); }
  };
  const clearKeys = async (): Promise<void> => { for (const key of [...keys]) await setKey(key, false); };
  const advance = async (ms: number): Promise<void> => { await page.clock.runFor(ms); elapsedMs += ms; };
  const maxTicks = options.maxTicks ?? 3600;
  let sawWrap = false, castSeenMs = -1, spawnMs = -1, castEndMs = -1, nextStartMs = -1;
  let guardAtWrap = 0, hpAtWrap = 0, hpAfterBlock = -1, blocked = false;
  let sawAlternative = false, sawTicket = false, nextActionKind = '', wrapDuringBusy = 0;
  let capturedWindup = false, triedPlayerAction = false, playerActionDuringWindow = false;
  let prevWorkerAction = '';
  for (let tick = 0; tick < maxTicks; tick++) {
    const snap = await arena(page).evaluate(el => {
      const health = (selector: string) => Number(document.querySelector(selector)?.getAttribute('aria-valuenow') ?? 0);
      return {
        phase: el.dataset.phase ?? '', px: Number(el.dataset.playerX ?? 0), wx: Number(el.dataset.workerX ?? 0),
        pAction: el.dataset.playerAction ?? '', wAction: el.dataset.workerAction ?? '',
        pReaction: el.dataset.playerReaction ?? '', pStun: Number(el.dataset.playerStun ?? 0),
        pStop: Number(el.dataset.playerStop ?? 0), pGuard: Number(el.dataset.playerGuard ?? 100),
        pY: Number(el.dataset.playerY ?? 0),
        pHp: health('#player-health'), wHp: health('#worker-health'),
        wTrolleyWrap: el.dataset.workerTrolleyWrap ?? '', wTrolleySlot: el.dataset.workerTrolleySlot ?? '',
        wSpecialPause: Number(el.dataset.workerSpecialPause ?? 0), wAttackPause: Number(el.dataset.workerAttackPause ?? 0),
        wCel: el.dataset.workerCel ?? '',
      };
    });
    if (snap.phase !== 'fighting') { await clearKeys(); await advance(40); continue; }
    if (snap.wAction !== '' && snap.wAction !== 'grandmaTrolleyWrap') {
      sawAlternative = true;
      if (snap.wAction === 'grandmaTicket') sawTicket = true;
    }
    if (prevWorkerAction !== 'grandmaTrolleyWrap' && snap.wAction === 'grandmaTrolleyWrap') {
      if (sawWrap) {
        if (snap.wTrolleySlot === 'busy' || snap.wTrolleyWrap !== '') wrapDuringBusy++;
      } else {
        sawWrap = true; castSeenMs = elapsedMs; guardAtWrap = snap.pGuard; hpAtWrap = snap.pHp;
        await clearKeys();
        await setKey('KeyS', true);
        await setKey('KeyL', true);
      }
    }
    if (sawWrap) {
      if (!capturedWindup && snap.wAction === 'grandmaTrolleyWrap' && snap.wTrolleyWrap === '' && snap.wCel === 'windup') {
        capturedWindup = true;
        await options.onShot?.('windup');
      }
      if (spawnMs < 0 && snap.wTrolleyWrap !== '') {
        spawnMs = elapsedMs;
        await options.onShot?.('outbound');
      }
      if (castEndMs < 0 && snap.wAction === '') castEndMs = elapsedMs;
      if (!blocked) {
        if (snap.pReaction === 'guard' || snap.pGuard < guardAtWrap - 0.5) {
          blocked = true; hpAfterBlock = snap.pHp;
          await options.onShot?.('block');
        }
      } else if (snap.wAction === '') {
        await clearKeys();
        if (!triedPlayerAction && castEndMs >= 0 && snap.pAction === '' && snap.pReaction === '' && snap.pStun <= 0 && snap.pStop <= 0) {
          triedPlayerAction = true;
          await setKey('KeyJ', true);
          await advance(20);
          await setKey('KeyJ', false);
          continue;
        }
        if (triedPlayerAction && snap.pAction !== '' && nextStartMs < 0) playerActionDuringWindow = true;
      }
      if (castEndMs >= 0 && snap.wAction !== '' && snap.wAction !== 'grandmaTrolleyWrap' && nextStartMs < 0) {
        nextStartMs = elapsedMs; nextActionKind = snap.wAction;
        await clearKeys();
        await options.onShot?.('after');
        break;
      }
    } else if (snap.wAction !== '') {
      await clearKeys();
    } else if (snap.pAction !== '' || snap.pReaction !== '' || snap.pStun > 0 || snap.pStop > 0) {
      await clearKeys();
    } else {
      const gapNow = Math.abs(snap.wx - snap.px);
      const toWorker = snap.wx >= snap.px ? 'KeyD' : 'KeyA';
      const away = snap.wx >= snap.px ? 'KeyA' : 'KeyD';
      await clearKeys();
      // Hold the Wrap band while the CPU's reuse pause runs: step to the band,
      // then jump in place (an airborne challenger makes the policy plant) so
      // Grandma never closes the gap before she chooses the next special.
      if (snap.pY === 0 && (snap.wSpecialPause > 0.14 || snap.wAttackPause > 0.14)) {
        if (gapNow < 475) await setKey(away, true);
        else if (gapNow > 685) await setKey(toWorker, true);
        else await page.keyboard.press('Space');
      }
    }
    prevWorkerAction = snap.wAction;
    await advance(20);
  }
  await clearKeys();
  expect(sawWrap, 'production CPU started Trolley Wrap').toBe(true);
  expect(castEndMs, 'the Wrap push finished its recovery').toBeGreaterThanOrEqual(0);
  return {
    sawWrap, tellMs: spawnMs - castSeenMs, blocked, hpAtWrap, hpAfterBlock,
    postCastIdleMs: nextStartMs > 0 && castEndMs > 0 ? nextStartMs - castEndMs : 0,
    playerActionDuringWindow, sawAlternative, sawTicket, nextActionKind, wrapDuringBusy,
  };
}

async function openVersusCpu(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'grandma');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  for (let i = 0; i < 180; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}


test('live Story queue chapter at mfc-queue: named grandma CPU throws Trolley Wrap on Warmup and Street with readable tell, low-guard answer, usable recovery and legal alternatives (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Story live CPU keyboard route on desktop');
  test.setTimeout(480_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // This route needs the Ticket opening, then a different choice at the same range.
  await pinRoundSeed(page);
  for (const difficulty of ['warmup', 'street'] as const) {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.addInitScript(({ diff, p1 }) => {
      localStorage.setItem('mu-boxer.settings', JSON.stringify({
        version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
        dev: { showHitboxes: false, combatCameraEnabled: true },
        controls: { keyboard: { p1 } },
      }));
      localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'queue' }));
    }, { diff: difficulty, p1: P1_KEYS });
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
    const result = await driveCpuWrap(page, {
      maxTicks: 2600,
      onShot: async stage => {
        await page.screenshot({ path: path.join(shots(), `wrap-story-queue-cpu-${difficulty}-${stage}-1366x768-ru.png`) });
      },
    });
    expect(result.tellMs, `${difficulty}: readable push tell before the cart releases`).toBeGreaterThanOrEqual(200);
    expect(result.blocked, `${difficulty}: live low guard holds the CPU outbound cart`).toBe(true);
    expect(result.hpAfterBlock, `${difficulty}: blocked CPU cart deals 0 HP`).toBe(result.hpAtWrap);
    const minIdleMs = (grandmaPacing(difficulty).specialYield - 0.16) * 1000;
    expect(result.postCastIdleMs, `${difficulty}: usable CPU recovery interval ${result.postCastIdleMs}ms >= ${minIdleMs}ms`).toBeGreaterThanOrEqual(minIdleMs);
    expect(result.playerActionDuringWindow, `${difficulty}: the live player starts a legal normal move inside the CPU recovery interval`).toBe(true);
    expect(result.sawAlternative && result.sawTicket, `${difficulty}: CPU makes legal Ticket alternatives in the same standing special pool`).toBe(true);
    expect(result.nextActionKind, `${difficulty}: a legal CPU action follows the recovery interval`).not.toBe('');
    expect(result.wrapDuringBusy, `${difficulty}: the CPU never selects another Wrap while its cart route is busy`).toBe(0);
    await waitRouteClears(page, 'worker', 400);
    expect(await attr(page, 'worker-trolley-slot'), `${difficulty}: shared slot returns ready after the Story route`).toBe('ready');
    expect(errors).toEqual([]);
  }
});

test('public Versus CPU named grandma policy throws Trolley Wrap under a live player standstill at the game camera (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus CPU route on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await openVersusCpu(page);
  const result = await driveCpuWrap(page, {
    onShot: async stage => {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), `wrap-versus-cpu-${stage}-1366x768-ru.png`) });
    },
  });
  expect(result.tellMs).toBeGreaterThanOrEqual(200);
  expect(result.blocked).toBe(true);
  expect(result.hpAfterBlock).toBe(result.hpAtWrap);
  const minIdleMs = (grandmaPacing('street').specialYield - 0.16) * 1000;
  expect(result.postCastIdleMs).toBeGreaterThanOrEqual(minIdleMs);
  expect(result.playerActionDuringWindow).toBe(true);
  expect(result.sawAlternative).toBe(true);
  expect(result.wrapDuringBusy).toBe(0);
  expect(errors).toEqual([]);
});

test('Free Practice offers the human Grandma Trolley Wrap chord on practice.html with pinned art (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Free Practice route on desktop');
  test.setTimeout(240_000);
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
  await setup.locator('[data-player=grandma]').click();
  await runTo(() => freeAttr('player'), 'grandma');
  await setup.locator('[data-dummy=boxer]').click();
  await runTo(() => freeAttr('dummy'), 'boxer');
  await setup.locator('[data-mode=idle]').click();
  await runTo(() => freeAttr('dummy-mode'), 'idle');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-player', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'boxer');
  await arena(page).focus();
  await positionAtGap(page, 560, 'p1');
  const hp0 = await hpNow(page, 'worker');
  await keyboardWrap(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
  await waitRoute(page, 'player', route => route.phase === 'outbound');
  for (let i = 0; i < 220 && await hpNow(page, 'worker') === hp0; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 18);
  await page.screenshot({ path: path.join(shots(), 'wrap-free-practice-human-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('real exported training moment during off-screen transit restores and continues the same Trolley Wrap route to catch and slot release (#1138)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'training moment flow on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const REDUCED = '?renderScale=0.25';
  const beginTraining = async (second = false): Promise<void> => {
    await page.goto(`${origin}/fight.html${REDUCED}`);
    await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
    await page.locator('#lineup-p1').selectOption('grandma');
    await page.locator('#lineup-p2').selectOption('boxer');
    await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await page.clock.pauseAt(new Date(second ? '2026-12-24T10:30:00Z' : '2026-12-24T10:00:00Z'));
    await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
    await page.locator('#start').click();
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-training', 'true');
    await waitPhase(page, 'fighting');
    await arena(page).focus();
  };
  await page.setViewportSize({ width: 1280, height: 1500 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await beginTraining();
  await keyboardWrap(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaTrolleyWrap');
  await waitRoute(page, 'player', route => route.phase === 'transit' && route.time > 0);
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const before = await routeOf(page, 'player');
  expect(before?.phase).toBe('transit');
  expect(await attr(page, 'player-trolley-slot')).toBe('busy');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#training-export').click();
  const download = await downloadPromise, pathToMoment = (await download.path())!;
  const data = JSON.parse(await readFile(pathToMoment, 'utf8')) as {
    kind: string; state: { trolley: { slots: { player: { availability: string } }; wraps: { player: { phase: string; x: number; time: number } | null } } };
  };
  expect(data.kind).toBe('mu-boxer-training-snapshot');
  expect(data.state.trolley.wraps.player?.phase).toBe('transit');
  expect(data.state.trolley.slots.player.availability).toBe('busy');
  await page.screenshot({ path: path.join(shots(), 'wrap-training-moment-transit-frozen-1280x1500-ru.png') });

  // A fresh page imports the real downloaded moment and continues from the exact transit state.
  await beginTraining(true);
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(pathToMoment);
  await expect(page.locator('#training-status')).toContainText('Момент восстановлен из файла');
  const restored = await routeOf(page, 'player');
  expect(restored?.phase).toBe('transit');
  expect(restored?.x).toBeCloseTo(before!.x, 1);
  expect(restored?.time).toBeCloseTo(before!.time, 2);
  expect(await attr(page, 'player-trolley-slot')).toBe('busy');
  await page.locator('#training-freeze').click();
  await waitRoute(page, 'player', route => route.phase === 'return');
  await waitRoute(page, 'player', route => route.phase === 'catch');
  await page.screenshot({ path: path.join(shots(), 'wrap-training-moment-restored-catch-1280x1500-ru.png') });
  await waitRouteClears(page, 'player');
  expect(await attr(page, 'player-trolley-slot'), 'the restored route still finishes its catch and releases the slot').toBe('ready');
  expect(errors).toEqual([]);
});
