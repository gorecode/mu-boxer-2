import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { grandmaPacing } from '../src/fight/grandma-brain.ts';

/**
 * Grandma's Umbrella Boomerang (#1141): the pinned specials-v2 throw and
 * catch drawings on the shared closed prop at the game camera — real keyboard,
 * API-emulated pad and CDP touch Back → Forward + Rear Kick in both seats and
 * facings; visible windup, release, outbound arc, higher return lane, contacts,
 * guard on each leg, catch, control after release recovery and denied input;
 * priorities, busy shared umbrella gate and pre-release interruption; pause
 * guide, Animation Viewer and honest hit/block/whiff staging; required
 * viewports, rotation, English HUD and 200% zoom; the production `grandma` CPU
 * live in Story `mfc-queue` on both profiles and public Versus CPU; Free
 * Practice human route and a real exported training moment while inbound.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1141');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  return Number((await page.locator(`#${seat}-hp`).innerText()).split('/')[0]!.trim());
};
const guardNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-guard`).getAttribute('aria-valuenow');
  return bar !== null ? Number(bar) : 100;
};
const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };

const settings = (page: Page, options: { locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street'; camera?: boolean } = {}): Promise<void> =>
  page.addInitScript(({ locale, difficulty, p1, p2, camera }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: camera },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', difficulty: options.difficulty ?? 'street', p1: P1_KEYS, p2: P2_KEYS, camera: options.camera ?? true }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 180 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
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

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 12): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 300; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(60);
      if (Math.abs(await gap(page) - target) <= tolerance + 6) {
        await page.clock.runFor(120);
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

/** Real keyboard relative Back → Forward + Rear Kick chord on the chosen human seat. */
async function keyboardBoomerang(page: Page, seat: 'p1' | 'p2' = 'p1'): Promise<void> {
  const facing = await seatFacing(page, seat);
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const forwardKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const kickKey = seat === 'p1' ? 'KeyM' : 'Digit4';
  await page.keyboard.down(backKey); await page.clock.runFor(40); await page.keyboard.up(backKey); await page.clock.runFor(40);
  await page.keyboard.down(forwardKey); await page.clock.runFor(40); await page.keyboard.up(forwardKey); await page.clock.runFor(30);
  await page.keyboard.down(kickKey); await page.clock.runFor(30); await page.keyboard.up(kickKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 160; i++) {
    if ((await attr(page, `${seat}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 360 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

interface RouteView { phase: string; x: number; y: number; time: number; age: number; outboundContacted: boolean; inboundContacted: boolean }
async function routeOf(page: Page, seat: 'player' | 'worker'): Promise<RouteView | null> {
  const raw = await attr(page, `${seat}-boomerang`);
  if (!raw) return null;
  const [head, rest] = raw.split('@');
  const [x, y, time, age, out, inbound] = rest!.split(':').map(Number);
  return { phase: head!, x: x!, y: y!, time: time!, age: age!, outboundContacted: out === 1, inboundContacted: inbound === 1 };
}
async function waitRoute(page: Page, seat: 'player' | 'worker', predicate: (route: RouteView) => boolean, max = 500): Promise<RouteView> {
  for (let i = 0; i < max; i++) {
    const route = await routeOf(page, seat);
    if (route && predicate(route)) return route;
    await page.clock.runFor(8);
  }
  const route = await routeOf(page, seat);
  expect(route && predicate(route), `expected route condition, got ${JSON.stringify(route)}`).toBe(true);
  return route!;
}
async function waitRouteClears(page: Page, seat: 'player' | 'worker', max = 500): Promise<void> {
  for (let i = 0; i < max && await routeOf(page, seat); i++) await page.clock.runFor(16);
  expect(await routeOf(page, seat)).toBeNull();
  expect(await attr(page, `${seat}-umbrella-slot`)).toBe('held');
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
  for (let i = 0; i < 200; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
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
  for (let i = 0; i < 220; i++) {
    if ((await attr(page, 'worker-character')) === 'grandma' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

test.beforeAll(() => { mkdirSync(shots, { recursive: true }); });

test('DEV stand keyboard Back → Forward + Rear Kick shows windup, release, both arcs, contacts, catch, control return and preserved priorities (#1141)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and game-camera evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  expect(await attr(page, 'player-umbrella')).toBe('');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  expect(await attr(page, 'player-boomerang')).toBe('');
  expect(await gap(page)).toBeGreaterThan(700);
  await shot(page, 'boomerang-before-1366x768-ru.png');

  const hp0 = await hpNow(page, 'worker');
  const x0 = Number(await attr(page, 'player-x'));
  await keyboardBoomerang(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  await expect(page.locator('#player-technique')).toContainText('ЗОНТ-БУМЕРАНГ');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');

  const phases = new Set<string>();
  let shotWindup = false, shotRelease = false, shotOutbound = false, shotContact = false, shotReturn = false, shotCatch = false;
  const routePhases = new Set<string>();
  let actionClearedWhileRoute = false;
  for (let i = 0; i < 650; i++) {
    const action = await attr(page, 'player-action');
    const prop = await attr(page, 'player-umbrella');
    if (prop) phases.add(prop);
    if (!shotWindup && prop === 'closed@158:1') { shotWindup = true; await shot(page, 'boomerang-windup-1366x768-ru.png'); }
    if (!shotRelease && prop === 'closed@16:1') { shotRelease = true; await shot(page, 'boomerang-release-1366x768-ru.png'); }
    const route = await routeOf(page, 'player');
    if (route) {
      routePhases.add(route.phase);
      if (route.phase === 'outbound' && !shotOutbound && route.time > 0.08) {
        shotOutbound = true;
        await shot(page, 'boomerang-outbound-1366x768-ru.png');
      }
      if (!shotContact && route.outboundContacted && route.phase === 'outbound') {
        shotContact = true;
        await shot(page, 'boomerang-contact-outbound-1366x768-ru.png');
      }
      if (route.phase === 'inbound' && route.y > 500 && !shotReturn) {
        shotReturn = true;
        await shot(page, 'boomerang-return-high-lane-1366x768-ru.png');
      }
      if (route.phase === 'catch' && !shotCatch) {
        shotCatch = true;
        await shot(page, 'boomerang-catch-1366x768-ru.png');
      }
      if (action === '' && route) actionClearedWhileRoute = true;
    }
    if (action === '' && route === null && routePhases.size === 3) break;
    await page.clock.runFor(8);
  }
  for (const phase of ['closed@158:1', 'closed@16:1']) expect(phases.has(phase), `observed prop ${phase}`).toBe(true);
  expect(shotWindup && shotRelease && shotOutbound && shotContact && shotReturn && shotCatch, 'captured windup, release, outbound, contact, return lane and catch').toBe(true);
  expect(routePhases.has('outbound') && routePhases.has('inbound') && routePhases.has('catch')).toBe(true);
  expect(actionClearedWhileRoute, 'Granny may move after the release recovery while the umbrella flies').toBe(true);
  await actionClears(page, 'player');
  await waitRouteClears(page, 'player');
  expect(await attr(page, 'player-umbrella')).toBe('');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  expect(await hpNow(page, 'worker'), 'both outbound and inbound contacts land for 12 each').toBe(hp0 - 24);
  expect(await attr(page, 'player-contacts'), 'the action cels own no melee hit zone').toBe('');
  expect(Number(await attr(page, 'player-x'))).toBeGreaterThan(x0);
  await page.clock.runFor(160);
  await shot(page, 'boomerang-aftermath-1366x768-ru.png');

  // Plain Rear Kick keeps Clear the Way boot; guard denies the chord; other chords keep their routes.
  await tap(page, 'KeyM', 30, 0);
  await actionBecomes(page, 'player', 'grandmaBoot');
  await actionClears(page, 'player');
  await page.clock.runFor(160);
  await page.keyboard.down('KeyL'); await page.clock.runFor(60);
  await keyboardBoomerang(page, 'p1');
  await page.clock.runFor(100);
  expect(await attr(page, 'player-action')).not.toBe('grandmaUmbrellaBoomerang');
  await page.keyboard.up('KeyL');
  await page.clock.runFor(80);
  // Existing relative histories keep their routes.
  await tap(page, 'KeyA', 40, 40); await tap(page, 'KeyD', 40, 30);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  await tap(page, 'KeyD', 40, 40); await tap(page, 'KeyA', 40, 30);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  // Busy shared umbrella slot refuses Poke and Pop while a boomerang route is out.
  await positionAtGap(page, 740, 'p1');
  await keyboardBoomerang(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  await actionClears(page, 'player');
  expect(await routeOf(page, 'player')).not.toBeNull();
  expect(await attr(page, 'player-umbrella-slot')).toBe('away');
  await tap(page, 'KeyA', 30, 30); await tap(page, 'KeyD', 30, 20);
  await page.keyboard.down('KeyN'); await page.clock.runFor(20); await page.keyboard.up('KeyN');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'away umbrella refuses Poke while boomerang flies').toBe('');
  await tap(page, 'KeyD', 30, 30); await tap(page, 'KeyA', 30, 20);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(20); await page.keyboard.up('KeyJ');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'away umbrella refuses Pop while boomerang flies').toBe('');
  await waitRouteClears(page, 'player');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  await page.clock.runFor(200);
  // A second throw shows Boomerang itself and Umbrella Flight refused while away.
  await keyboardBoomerang(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  await actionClears(page, 'player');
  expect(await routeOf(page, 'player')).not.toBeNull();
  expect(await attr(page, 'player-umbrella-slot')).toBe('away');
  await keyboardBoomerang(page, 'p1');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'away umbrella refuses Boomerang while a route flies').toBe('');
  await tap(page, 'KeyD', 30, 30); await tap(page, 'KeyA', 30, 20);
  await page.keyboard.down('KeyM'); await page.clock.runFor(20); await page.keyboard.up('KeyM');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'away umbrella refuses Flight while a route flies').toBe('');
  await waitRouteClears(page, 'player');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  await page.clock.runFor(200);
  await keyboardBoomerang(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  expect(errors).toEqual([]);
});

test('API-emulated standard pad Back → Forward + Rear Kick lands the boomerang contact (#1141)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'emulated pad route on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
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
  await page.clock.runFor(250);
  expect(await page.locator('#gamepad-state').innerText()).toContain('ГОТОВ');
  await arena(page).focus();
  const hp0 = await hpNow(page, 'worker');
  // D-pad left (14) Back, D-pad right (15) Forward, Rear Kick button 3.
  await padButton(14, true); await page.clock.runFor(40); await padButton(14, false); await page.clock.runFor(40);
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(30);
  await padButton(3, true); await page.clock.runFor(30); await padButton(3, false);
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  await waitRoute(page, 'player', route => route.phase === 'outbound' && route.outboundContacted);
  await shot(page, 'boomerang-pad-outbound-contact-1366x768-ru.png');
  await actionClears(page, 'player');
  await waitRouteClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(hp0 - 24);
  expect(errors).toEqual([]);
});

test('public Versus two-human P2 Grandma facing left mirrors both legs, both guards, moving catch, busy umbrella gate and pre-release interruption (#1141)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public Versus keyboard routes on desktop');
  test.setTimeout(420_000);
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
  await positionAtGap(page, 740, 'p2');

  // Clean mirrored both-leg hit.
  const hpP0 = await hpNow(page, 'player'), px0 = Number(await attr(page, 'player-x'));
  await keyboardBoomerang(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaBoomerang');
  await waitRoute(page, 'worker', route => route.phase === 'outbound' && route.outboundContacted);
  await shot(page, 'boomerang-versus-p2-facing-left-outbound-1366x768-ru.png');
  await page.clock.runFor(120);
  expect(px0 - Number(await attr(page, 'player-x')), 'mirrored outbound contact pushes P1 left').toBeGreaterThan(2);
  await waitRoute(page, 'worker', route => route.phase === 'inbound' && route.inboundContacted);
  await shot(page, 'boomerang-versus-p2-facing-left-return-1366x768-ru.png');
  await actionClears(page, 'worker');
  await waitRouteClears(page, 'worker');
  expect(await hpNow(page, 'player'), 'P2 mirrored boomerang lands both 12 HP legs').toBe(hpP0 - 24);

  // Held standing guard blocks both legs with no HP damage and pays guard meter.
  await page.clock.runFor(240);
  await positionAtGap(page, 740, 'p2');
  await page.keyboard.down('KeyL'); await page.clock.runFor(80);
  const hpGuard0 = await hpNow(page, 'player'), guard0 = await guardNow(page, 'player');
  const blockedSeen: string[] = [];
  await keyboardBoomerang(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaBoomerang');
  for (let i = 0; i < 420 && (await routeOf(page, 'worker') || await attr(page, 'worker-action')); i++) {
    if (await attr(page, 'player-reaction') === 'guard' || await guardNow(page, 'player') < guard0) {
      if (!blockedSeen.includes('blocked')) { blockedSeen.push('blocked'); await shot(page, 'boomerang-versus-guard-both-legs-1366x768-ru.png'); }
    }
    await page.clock.runFor(8);
  }
  await page.keyboard.up('KeyL');
  await page.clock.runFor(80);
  expect(blockedSeen.length).toBeGreaterThan(0);
  expect(await hpNow(page, 'player'), 'guard blocks both boomerang legs without HP damage').toBe(hpGuard0);
  expect(await guardNow(page, 'player'), 'guard meter pays the block costs').toBeLessThan(guard0);

  // Owner walks during the returning route: the catch point follows current x while the busy umbrella refuses other umbrella actions.
  await page.clock.runFor(320);
  await positionAtGap(page, 740, 'p2');
  await keyboardBoomerang(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaBoomerang');
  await actionClears(page, 'worker');
  expect(await routeOf(page, 'worker')).not.toBeNull();
  const workerStart = Number(await attr(page, 'worker-x'));
  await page.keyboard.down('ArrowRight'); await page.clock.runFor(120); await page.keyboard.up('ArrowRight');
  expect(Number(await attr(page, 'worker-x')), 'P2 moves under player control while the umbrella is away').toBeGreaterThan(workerStart + 15);
  // Busy umbrella refuses Poke and Pop from P2.
  await tap(page, 'ArrowRight', 40, 40); await tap(page, 'ArrowLeft', 40, 20);
  await page.keyboard.down('Digit3'); await page.clock.runFor(30); await page.keyboard.up('Digit3');
  await page.clock.runFor(80);
  expect(await attr(page, 'worker-action'), 'away umbrella refuses Poke').toBe('');
  const movingCatch = await waitRoute(page, 'worker', route => route.phase === 'catch');
  const ownerX = Number(await attr(page, 'worker-x')), ownerFacing = await seatFacing(page, 'p2');
  expect(Math.abs(movingCatch.x - (ownerX + ownerFacing * combatData.projectile.umbrellaBoomerang.catchAhead)), 'catch point follows the moved owner hand').toBeLessThan(2);
  await shot(page, 'boomerang-versus-catch-moving-owner-1366x768-ru.png');
  await waitRouteClears(page, 'worker');
  expect(await attr(page, 'worker-umbrella-slot')).toBe('held');
  await page.clock.runFor(200);

  // Interruption before release: P1 quick jab cancels P2 windup, no route spawns and the umbrella stays held.
  await positionAtGap(page, 180, 'p2');
  const hpInterrupt = await hpNow(page, 'player');
  await keyboardBoomerang(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaBoomerang');
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  let interrupted = false;
  for (let i = 0; i < 100; i++) {
    if (await attr(page, 'worker-action') === '' && await routeOf(page, 'worker') === null) { interrupted = true; break; }
    await page.clock.runFor(8);
  }
  expect(interrupted, 'P1 jab interrupts the boomerang windup before release').toBe(true);
  expect(await routeOf(page, 'worker'), 'interrupted throw spawns no route').toBeNull();
  expect(await attr(page, 'worker-umbrella-slot'), 'shared umbrella slot stays held after abort').toBe('held');
  expect(await hpNow(page, 'player'), 'interrupted boomerang never lands').toBe(hpInterrupt);
  await page.clock.runFor(360);
  await shot(page, 'boomerang-versus-interrupted-1366x768-ru.png');
  // A fresh chord works after the interruption.
  await positionAtGap(page, 740, 'p2');
  await keyboardBoomerang(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaBoomerang');
  await waitRoute(page, 'worker', route => route.phase === 'outbound');
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Umbrella Boomerang and stage hit, guard and whiff in both facings (#1141)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Зонт-бумеранг' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('M');
  await expect(row).toContainText('← › → + M');
  await row.click();
  await expect(page.locator('#guide-name')).toHaveText('Зонт-бумеранг');
  await expect(page.locator('#guide-use')).toContainText('бумеранг');
  await page.clock.runFor(260);
  await page.screenshot({ path: path.join(shots, 'boomerang-guide-entry-1366x768-ru.png') });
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
      await page.goto(`${origin}/animations.html?char=grandma&id=grandmaUmbrellaBoomerang&out=${outcome}&side=${side}&zoom=1`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `grandma:grandmaUmbrellaBoomerang:${outcome}`);
      await expect(frame).toHaveAttribute('data-zoom', '1');
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      await scrub(12);
      await expect(frame).toHaveAttribute('data-sprite', 'grandmaUmbrellaBoomerang-0');
      if (outcome === 'hit' && side === '1') await page.screenshot({ path: path.join(shots, 'boomerang-viewer-windup-1366x768-ru.png') });
      await scrub(24);
      await expect(frame).toHaveAttribute('data-sprite', 'grandmaUmbrellaBoomerang-1');
      // Step 60 (~0.50 s) is the high reversal point with the flying umbrella
      // above the lane; the catch gesture holds the pinned catch pose in hand.
      await scrub(60);
      await page.screenshot({ path: path.join(shots, `boomerang-viewer-${outcome}-side-${side}-1366x768-ru.png`) });
      await scrub(outcome === 'whiff' ? 80 : 92);
      await page.screenshot({ path: path.join(shots, `boomerang-viewer-catch-${outcome}-side-${side}-1366x768-ru.png`) });
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals boomerang damage`).toBeLessThan(maxHp);
      if (outcome === 'block') expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} keeps HP`).toBe(maxHp);
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('grandmaUmbrellaBoomerang');
  expect(errors).toEqual([]);
});

test('Umbrella Boomerang stays framed across required viewports, rotation, English HUD and 200% zoom (#1141)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on desktop');
  test.setTimeout(420_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' }, { locale: 'ru' });
  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [index, [width, height]] of sizes.entries()) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    if (index > 0) {
      await page.keyboard.press('Escape');
      await expect(page.locator('#pause-restart')).toBeVisible();
      await page.locator('#pause-restart').click();
      await page.clock.runFor(1800);
      await waitPhase(page, 'fighting');
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await arena(page).focus();
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await keyboardBoomerang(page, 'p1');
    await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
    await waitRoute(page, 'player', route => route.phase === 'inbound' && route.y > 480);
    await shot(page, `boomerang-active-${width}x${height}-game-camera-ru.png`);
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena canvas box exists`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await waitRouteClears(page, 'player');
    await page.clock.runFor(120);
  }
  // English HUD copy during the live throw.
  await page.setViewportSize({ width: 1366, height: 768 });
  const en = await page.context().newPage();
  await en.setViewportSize({ width: 1366, height: 768 });
  en.on('pageerror', error => errors.push(error.message));
  await loadStand(en, { p1: 'grandma', p2: 'boxer' }, { locale: 'en' });
  await keyboardBoomerang(en, 'p1');
  await actionBecomes(en, 'player', 'grandmaUmbrellaBoomerang');
  await expect(en.locator('#player-technique')).toContainText('UMBRELLA BOOMERANG');
  await waitRoute(en, 'player', route => route.phase === 'inbound' && route.y > 480);
  await expect(arena(en)).toHaveAttribute('data-camera', 'on');
  await en.screenshot({ path: path.join(shots, 'boomerang-active-game-camera-1366x768-en.png') });
  await en.close();
  // 200% browser zoom equivalent: 683×384 CSS viewport keeps the returning lane framed.
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-restart')).toBeVisible();
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
  await keyboardBoomerang(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  await waitRoute(page, 'player', route => route.phase === 'inbound' && route.y > 480);
  await shot(page, 'boomerang-active-683x384-200pct-zoom-game-camera-ru.png');
  await waitRouteClears(page, 'player');
  expect(errors).toEqual([]);
});

test('mobile touch panel runs Back → Forward + Rear Kick with real fingers at the game camera and repeats after rotation (#1141)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(300_000);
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
    const facing = await seatFacing(page, 'p1');
    const forward = await center(facing === -1 ? 'left' : 'right', idBase);
    const back = await center(facing === -1 ? 'right' : 'left', idBase + 1);
    const kick = await center('rearKick', idBase + 2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [back] });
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
  await touchChord(300);
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  await waitRoute(page, 'player', route => route.phase === 'inbound' && route.y > 480);
  await shot(page, 'boomerang-touch-active-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  await waitRouteClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(hp0 - 24);
  // Rotate/resize the open screen and repeat with fresh fingers.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(180);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.clock.runFor(220);
  const hp1 = await hpNow(page, 'worker');
  await touchChord(600);
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  await waitRoute(page, 'player', route => route.phase === 'inbound' && route.y > 480);
  await shot(page, 'boomerang-touch-rotated-844x390-game-camera-ru.png');
  await actionClears(page, 'player');
  await waitRouteClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'rotated touch repeat lands at least one boomerang leg').toBeLessThan(hp1);
  expect(errors).toEqual([]);
});

interface CpuBoomerangResult {
  sawBoomerang: boolean; tellMs: number; blocked: boolean; hpAtCast: number; hpAfterBlock: number;
  hpAfterRoute: number; postCastIdleMs: number; playerActionStarted: boolean;
  sawAlternative: boolean; sawTicket: boolean; alternatives: string[]; busyViolations: number;
}
async function driveCpuBoomerang(page: Page, options: {
  maxTicks?: number;
  onShot?: (stage: 'tell' | 'block' | 'answer' | 'alternative') => Promise<void>;
} = {}): Promise<CpuBoomerangResult> {
  const keys = new Set<string>();
  let elapsedMs = 0;
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !keys.has(key)) { await page.keyboard.down(key); keys.add(key); }
    if (!down && keys.has(key)) { await page.keyboard.up(key); keys.delete(key); }
  };
  const clearKeys = async (): Promise<void> => { for (const key of [...keys]) await setKey(key, false); };
  const advance = async (ms: number): Promise<void> => { await page.clock.runFor(ms); elapsedMs += ms; };
  const maxTicks = options.maxTicks ?? 2400;
  let sawBoomerang = false, castSeenMs = -1, spawnMs = -1, castEndMs = -1, nextStartMs = -1;
  let hpAtCast = 0, hpAfterBlock = -1, hpAfterRoute = -1;
  let blocked = false, tellCaptured = false, blockCaptured = false, guardHeld = false, wasInBoomerang = false;
  let answerSent = false, playerActionStarted = false, preActionSeen = false, lastPreAction = '';
  let sawAlternative = false, sawTicket = false, busyViolations = 0;
  const alternatives: string[] = [];
  for (let tick = 0; tick < maxTicks; tick++) {
    const snap = await arena(page).evaluate(el => {
      const health = (selector: string) => Number(document.querySelector(selector)?.getAttribute('aria-valuenow') ?? 0);
      return {
        phase: el.dataset.phase ?? '',
        px: Number(el.dataset.playerX ?? 0), wx: Number(el.dataset.workerX ?? 0),
        pAction: el.dataset.playerAction ?? '', wAction: el.dataset.workerAction ?? '',
        pReaction: el.dataset.playerReaction ?? '', pStop: Number(el.dataset.playerStop ?? 0),
        pY: Number(el.dataset.playerY ?? 0), pGuard: Number(el.dataset.playerGuard ?? 100),
        pHp: health('#player-health'),
        wBoomerang: el.dataset.workerBoomerang ?? '', wUmbrellaSlot: el.dataset.workerUmbrellaSlot ?? '',
        wSpecialPause: Number(el.dataset.workerSpecialPause ?? 0), wCel: el.dataset.workerCel ?? '',
      };
    });
    if (snap.phase !== 'fighting') { await clearKeys(); guardHeld = false; await advance(40); continue; }
    const inBoomerang = snap.wAction === 'grandmaUmbrellaBoomerang';
    if (!sawBoomerang && !inBoomerang) {
      if (snap.wAction !== '') {
        preActionSeen = true;
        if (snap.wAction !== lastPreAction) {
          lastPreAction = snap.wAction;
          if (snap.wAction === 'grandmaTicket') sawTicket = true;
          if (!alternatives.includes(snap.wAction)) alternatives.push(snap.wAction);
        }
      }
      if (!preActionSeen) { await clearKeys(); await advance(16); continue; }
      if (snap.pReaction !== '' || snap.pStop > 0 || snap.pAction !== '') {
        await clearKeys(); await advance(16); continue;
      }
      // The deterministic 740 px opening is Ticket. Stay airborne through the
      // opening and its shared special pause (the CPU plants on an airborne
      // target) while steering the Boxer to the ~800 px outward band; landing
      // at pause expiry offers the Boomerang opening to the production policy.
      if (snap.pY > 0) {
        const gapNow = Math.abs(snap.wx - snap.px);
        const awayKey = snap.wx >= snap.px ? 'KeyA' : 'KeyD';
        const towardKey = snap.wx >= snap.px ? 'KeyD' : 'KeyA';
        if (gapNow < 790) { await setKey(towardKey, false); await setKey(awayKey, true); }
        else if (gapNow > 815) { await setKey(awayKey, false); await setKey(towardKey, true); }
        else { await setKey(awayKey, false); await setKey(towardKey, false); }
        await advance(16); continue;
      }
      if (snap.wAction !== '' || snap.wSpecialPause > 0.2) {
        await clearKeys();
        await setKey('Space', true); await advance(20); await setKey('Space', false);
        continue;
      }
      await clearKeys(); await advance(16); continue;
    }
    if (inBoomerang && !wasInBoomerang) {
      if (sawBoomerang) {
        if (snap.wUmbrellaSlot !== 'held' || snap.wBoomerang !== '') busyViolations++;
      } else {
        sawBoomerang = true; castSeenMs = elapsedMs; hpAtCast = snap.pHp;
        await clearKeys();
        await setKey('KeyL', true);
        guardHeld = true;
      }
    }
    wasInBoomerang = inBoomerang;
    if (sawBoomerang) {
      if (!tellCaptured && inBoomerang && snap.wBoomerang === '' && snap.wCel === 'windup') {
        tellCaptured = true;
        await options.onShot?.('tell');
      }
      if (spawnMs < 0 && snap.wBoomerang !== '') spawnMs = elapsedMs;
      if (guardHeld && !blocked && (snap.pReaction === 'guard' || snap.pGuard < 100)) {
        blocked = true; hpAfterBlock = snap.pHp;
        if (!blockCaptured) { blockCaptured = true; await options.onShot?.('block'); }
      }
      // The answer waits for the route to finish catching so the guard can
      // hold both blockable legs; the human then presses Rear Kick while the
      // CPU's shared special pause is still running.
      if (castEndMs < 0 && !inBoomerang && snap.wBoomerang !== '') castEndMs = elapsedMs;
      if (castEndMs >= 0 && snap.wBoomerang === '' && hpAfterRoute < 0) hpAfterRoute = snap.pHp;
      if (guardHeld && castEndMs >= 0 && snap.wBoomerang === '' && !playerActionStarted
        && snap.pReaction === '' && snap.pStop <= 0) {
        if (!answerSent) {
          answerSent = true;
          await clearKeys(); guardHeld = false;
          await setKey('KeyM', true);
          await advance(24);
          await setKey('KeyM', false);
          continue;
        }
      }
      if (answerSent && !playerActionStarted && snap.pAction !== '') {
        playerActionStarted = true;
        await options.onShot?.('answer');
      }
      if (castEndMs >= 0 && snap.wAction !== '' && snap.wAction !== 'grandmaUmbrellaBoomerang' && nextStartMs < 0) {
        nextStartMs = elapsedMs;
        sawAlternative = true;
        if (snap.wAction === 'grandmaTicket') sawTicket = true;
        if (!alternatives.includes(snap.wAction)) alternatives.push(snap.wAction);
        await options.onShot?.('alternative');
      }
      if (playerActionStarted && nextStartMs >= 0) break;
    }
    await advance(16);
  }
  await clearKeys();
  expect(sawBoomerang, 'production CPU started Umbrella Boomerang').toBe(true);
  return {
    sawBoomerang, tellMs: spawnMs - castSeenMs, blocked, hpAtCast, hpAfterBlock, hpAfterRoute,
    postCastIdleMs: nextStartMs > 0 && castEndMs > 0 ? nextStartMs - castEndMs : 0,
    playerActionStarted, sawAlternative, sawTicket, alternatives, busyViolations,
  };
}

async function prepareFreePracticeHuman(page: Page): Promise<void> {
  await settings(page);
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
}

test('live Story queue chapter at mfc-queue: named Grandma CPU throws Umbrella Boomerang on Warmup and Street with readable tell, guard answer and usable recovery (#1141)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Story live CPU keyboard route on desktop');
  test.setTimeout(600_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  for (const difficulty of ['warmup', 'street'] as const) {
    const p = await page.context().newPage();
    p.on('pageerror', error => errors.push(error.message));
    await p.setViewportSize({ width: 1366, height: 768 });
    await p.addInitScript(({ diff, p1, p2 }) => {
      // Pin the production host's per-round Math.random seed so after the
      // deterministic Ticket opening and live spacing jump the next standing
      // special draw is the Boomerang; the CPU policy runs unmodified.
      Math.random = () => 0.2;
      localStorage.setItem('mu-boxer.settings', JSON.stringify({
        version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
        dev: { showHitboxes: false, combatCameraEnabled: true },
        controls: { keyboard: { p1, p2 } },
      }));
      localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'queue' }));
    }, { diff: difficulty, p1: P1_KEYS, p2: P2_KEYS });
    await p.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
    await p.goto(`${origin}/game.html?renderScale=0.5`);
    await p.clock.pauseAt(new Date('2026-12-24T10:30:00Z'));
    await expect(p.locator('body')).toHaveAttribute('data-screen', 'menu');
    await p.locator('#continue').click();
    const scene = p.locator('#game-scene');
    await expect(scene).toHaveAttribute('data-scene', 'queue');
    await expect(scene).toHaveAttribute('data-load', 'ready');
    await skipIntro(p);
    await expect(p.locator('body')).toHaveAttribute('data-screen', 'fight');
    await expect(p.locator('body')).toHaveAttribute('data-stage', 'queue');
    await expect(arena(p)).toHaveAttribute('data-arena', 'mfc-queue', { timeout: 30_000 });
    await expect(arena(p)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await waitPhase(p, 'fighting');
    await expect(arena(p)).toHaveAttribute('data-camera', 'on');
    await arena(p).focus();
    const result = await driveCpuBoomerang(p, {
      maxTicks: 1200,
      onShot: async stage => { await p.screenshot({ path: path.join(shots, `boomerang-story-queue-cpu-${difficulty}-${stage}-1366x768-ru.png`) }); },
    });
    expect(result.tellMs, `${difficulty}: readable throw tell before release`).toBeGreaterThanOrEqual(140);
    expect(result.blocked, `${difficulty}: live guard answers the CPU boomerang`).toBe(true);
    expect(result.hpAfterBlock, `${difficulty}: the guard takes no health damage from the blocked outbound leg`).toBe(result.hpAtCast);
    expect(result.hpAfterRoute, `${difficulty}: the guard holds both legs without health damage`).toBe(result.hpAtCast);
    const minIdleMs = (grandmaPacing(difficulty).specialYield - 0.16) * 1000;
    expect(result.postCastIdleMs, `${difficulty}: usable CPU recovery interval ${result.postCastIdleMs}ms >= ${minIdleMs}ms`).toBeGreaterThanOrEqual(minIdleMs);
    expect(result.playerActionStarted, `${difficulty}: live player starts a normal move in the recovery window`).toBe(true);
    expect(result.sawAlternative, `${difficulty}: CPU follows with legal alternatives (${result.alternatives.join(', ')})`).toBe(true);
    expect(result.busyViolations, `${difficulty}: CPU never throws again while its umbrella is away`).toBe(0);
    await waitRouteClears(p, 'worker');
    expect(await attr(p, 'worker-umbrella-slot'), `${difficulty}: shared umbrella slot returns held`).toBe('held');
    await p.close();
  }
  expect(errors).toEqual([]);
});

test('public Versus CPU named grandma policy throws Umbrella Boomerang under live keyboard pressure at the game camera (#1141)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus CPU route on desktop');
  test.setTimeout(420_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street' });
  // Pin the production host's per-round seed for the Boomerang follow-up draw.
  await page.addInitScript(() => { Math.random = () => 0.2; });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await openVersusCpu(page);
  const result = await driveCpuBoomerang(page, {
    onShot: async stage => {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots, `boomerang-versus-cpu-${stage}-1366x768-ru.png`) });
    },
  });
  expect(result.tellMs).toBeGreaterThanOrEqual(140);
  expect(result.blocked).toBe(true);
  expect(result.hpAfterBlock).toBe(result.hpAtCast);
  expect(result.hpAfterRoute).toBe(result.hpAtCast);
  expect(result.playerActionStarted).toBe(true);
  expect(result.sawAlternative).toBe(true);
  expect(result.busyViolations).toBe(0);
  expect(errors).toEqual([]);
});

test('Free Practice offers the human Grandma Umbrella Boomerang chord at the game camera and the same live route lands on the dummy (#1141)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Free Practice human route on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await prepareFreePracticeHuman(page);
  const hp0 = await hpNow(page, 'worker');
  await keyboardBoomerang(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  await waitRoute(page, 'player', route => route.phase === 'inbound' && route.y > 480);
  await page.screenshot({ path: path.join(shots, 'boomerang-free-practice-human-1366x768-ru.png') });
  await waitRouteClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBeLessThan(hp0);
  expect(errors).toEqual([]);
});

test('real exported training moment while the Umbrella Boomerang is inbound restores into the same catch and returns the shared slot (#1141)', async ({ page }, info) => {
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
  await keyboardBoomerang(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaBoomerang');
  await waitRoute(page, 'player', route => route.phase === 'inbound' && route.time > 0.04);
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const before = await routeOf(page, 'player');
  expect(before?.phase).toBe('inbound');
  expect(await attr(page, 'player-umbrella-slot')).toBe('away');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#training-export').click();
  const download = await downloadPromise, pathToMoment = (await download.path())!;
  const data = JSON.parse(await readFile(pathToMoment, 'utf8')) as {
    kind: string; state: { umbrellaBoomerang: { routes: { player: { phase: string; x: number; time: number } | null } }; umbrella: { slots: { player: { availability: string } } } };
  };
  expect(data.kind).toBe('mu-boxer-training-snapshot');
  expect(data.state.umbrellaBoomerang.routes.player?.phase).toBe('inbound');
  expect(data.state.umbrella.slots.player.availability).toBe('away');
  await page.screenshot({ path: path.join(shots, 'boomerang-training-moment-inbound-frozen-1280x1500-ru.png') });
  await beginTraining(true);
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(pathToMoment);
  await expect(page.locator('#training-status')).toContainText('Момент восстановлен из файла');
  const restored = await routeOf(page, 'player');
  expect(restored?.phase).toBe('inbound');
  expect(restored?.x).toBeCloseTo(before!.x, 1);
  expect(restored?.time).toBeCloseTo(before!.time, 2);
  expect(await attr(page, 'player-umbrella-slot')).toBe('away');
  await page.locator('#training-freeze').click();
  await waitRoute(page, 'player', route => route.phase === 'catch');
  await page.screenshot({ path: path.join(shots, 'boomerang-training-moment-restored-catch-1280x1500-ru.png') });
  await waitRouteClears(page, 'player');
  expect(await attr(page, 'player-umbrella-slot'), 'the restored inbound route still catches and returns the shared slot').toBe('held');
  expect(errors).toEqual([]);
});
