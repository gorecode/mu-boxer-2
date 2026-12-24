import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';

/**
 * Grandma's Umbrella Pop (#1139): the pinned specials-v2 art with separate
 * character and open/closed prop images on the real hosts at the game camera —
 * keyboard, API-emulated pad and touch Forward → Back + Light chords in both
 * facings, prop phases, clean/guard push and interruption resets, the existing
 * Ticket/Queue/plain priority, the Animation Viewer scenes, responsive
 * viewports and the named CPU in the live Queue Story chapter and Free
 * Practice. Screenshots land under docs/verification/issue-1139/.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1139');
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

const settings = (page: Page, options: { locale?: 'ru' | 'en'; p1?: typeof P1_KEYS } = {}): Promise<void> =>
  page.addInitScript(({ locale, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', p1: options.p1 ?? P1_KEYS, p2: P2_KEYS }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { locale?: 'ru' | 'en'; p1?: typeof P1_KEYS; viewport?: { width: number; height: number } } = {}): Promise<void> {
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
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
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

/** Real keyboard Forward → Back + Light chord on the chosen human seat, relative to its facing. */
async function keyboardPop(page: Page, seat: 'p1' | 'p2' = 'p1'): Promise<void> {
  const facing = await seatFacing(page, seat);
  const forwardKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const lightKey = seat === 'p1' ? 'KeyJ' : 'Digit1';
  await page.keyboard.down(forwardKey);
  await page.clock.runFor(40);
  await page.keyboard.up(forwardKey);
  await page.clock.runFor(40);
  await page.keyboard.down(backKey);
  await page.clock.runFor(40);
  await page.keyboard.up(backKey);
  await page.clock.runFor(30);
  await page.keyboard.down(lightKey);
  await page.clock.runFor(30);
  await page.keyboard.up(lightKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 240 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function waitUmbrella(page: Page, seat: 'player' | 'worker', expected: string | ((value: string) => boolean), maxSteps = 80): Promise<boolean> {
  for (let i = 0; i < maxSteps; i++) {
    const value = await attr(page, `${seat}-umbrella`);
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

test('non-training stand at game camera: keyboard Forward → Back + Light blooms the umbrella through every prop phase and lands one clean -15 pulse (#1139)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and game-camera evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  expect(await attr(page, 'player-umbrella')).toBe('');
  await walkTo(page, 'KeyD', 320);
  const hp0 = await hpNow(page, 'worker');
  const x0 = Number(await attr(page, 'player-x'));
  await keyboardPop(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  await expect(page.locator('#player-technique')).toContainText('РАСКРЫТЬ ЗОНТ');

  const phases = new Set<string>();
  let shotClosed = false, shotPrebloom = false, shotBloom = false, shotOpen = false, shotFold = false;
  for (let i = 0; i < 180 && await attr(page, 'player-action') === 'grandmaUmbrellaPop'; i++) {
    const value = await attr(page, 'player-umbrella');
    if (value) phases.add(value);
    if (!shotClosed && value === 'closed@36:1') { shotClosed = true; await shot(page, 'umbrella-pop-startup-closed-1366x768-ru.png'); }
    if (!shotPrebloom && value === 'closed@1:1') { shotPrebloom = true; await shot(page, 'umbrella-pop-handle-prebloom-closed-1366x768-ru.png'); }
    if (!shotBloom && value === 'open@-90:0.55') { shotBloom = true; await shot(page, 'umbrella-pop-bloom-1366x768-ru.png'); }
    if (!shotOpen && (await attr(page, 'player-cel')) === 'active') { shotOpen = true; await shot(page, 'umbrella-pop-contact-active-1366x768-ru.png'); }
    if (!shotFold && value === 'closed@37:1') { shotFold = true; await shot(page, 'umbrella-pop-fold-recovery-1366x768-ru.png'); }
    await page.clock.runFor(4);
  }
  for (const phase of ['closed@36:1', 'closed@1:1', 'open@-90:0.55', 'open@-90:1', 'closed@37:1']) {
    expect(phases.has(phase), `observed prop phase ${phase} (${[...phases].join(', ')})`).toBe(true);
  }
  expect(shotClosed && shotPrebloom && shotBloom && shotOpen && shotFold, 'startup, pre-bloom handle, bloom, active contact and fold-away captures').toBe(true);
  await actionClears(page, 'player');
  expect(await attr(page, 'player-umbrella')).toBe('');
  expect(await hpNow(page, 'worker'), 'one clean canopy pulse takes exactly 15 HP').toBe(hp0 - 15);
  // Only the tiny directional chord taps can shift the root; the move itself declares no advance.
  expect(Math.abs(Number(await attr(page, 'player-x')) - x0), 'no canopy root advance').toBeLessThan(15);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(['heavy', '']).toContain(await attr(page, 'worker-reaction'));
  await page.clock.runFor(120);
  await shot(page, 'umbrella-pop-aftermath-1366x768-ru.png');

  // Plain Light keeps the ordinary palm route and does not replay the chord.
  await walkTo(page, 'KeyD', 170);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  for (let i = 0; i < 60 && !/^grandma(Near|Far)Palm$/.test(await attr(page, 'player-action')); i++) await page.clock.runFor(16);
  expect(await attr(page, 'player-action')).toMatch(/^grandma(Near|Far)Palm$/);
  await actionClears(page, 'player');

  // Held guard refuses the chord; Down + Light keeps the crouching palm priority.
  await page.keyboard.down('KeyL');
  await page.clock.runFor(60);
  await keyboardPop(page, 'p1');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action')).not.toBe('grandmaUmbrellaPop');
  await page.keyboard.up('KeyL');
  await page.clock.runFor(120);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(30);
  await page.keyboard.down('KeyD'); await page.clock.runFor(30); await page.keyboard.up('KeyD');
  await page.clock.runFor(30);
  await page.keyboard.down('KeyA'); await page.clock.runFor(30); await page.keyboard.up('KeyA');
  await page.clock.runFor(20);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'grandmaLowPalm');
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');

  // Back → Forward + Light still starts Ticket No. 111; Forward → Forward + Heavy still starts the Queue.
  await walkTo(page, 'KeyA', 380, false);
  await page.keyboard.down('KeyA'); await page.clock.runFor(40); await page.keyboard.up('KeyA'); await page.clock.runFor(40);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(30);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'grandmaTicket');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(40);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(30);
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'grandmaQueue');
  await actionClears(page, 'player');

  // Far whiff outside the canopy band costs nothing.
  await walkTo(page, 'KeyA', 560, false);
  expect(await gap(page)).toBeGreaterThanOrEqual(540);
  const hpFar = await hpNow(page, 'worker');
  await keyboardPop(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  expect(await hpNow(page, 'worker'), 'out-of-range umbrella pop whiffs with zero damage').toBe(hpFar);
  expect(errors).toEqual([]);
});

test('non-training stand: API-emulated pad Forward → Back + Light lands the canopy pulse and touch chord works on mobile (#1139)', async ({ page }, info) => {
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
  await padButton(15, true);
  for (let i = 0; i < 400 && await gap(page) > 320; i++) await page.clock.runFor(40);
  await padButton(15, false);
  await page.clock.runFor(180);
  const hp0 = await hpNow(page, 'worker');
  // D-pad right (15) forward, D-pad left (14) back, Light (0).
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(40);
  await padButton(14, true); await page.clock.runFor(40); await padButton(14, false); await page.clock.runFor(30);
  await padButton(0, true); await page.clock.runFor(30); await padButton(0, false);
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  expect(await waitUmbrella(page, 'player', 'open@-90:1', 100)).toBe(true);
  await shot(page, 'umbrella-pop-pad-contact-1366x768-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 15);
  expect(errors).toEqual([]);
});

test('public Versus two-human P2 Grandma facing left hits cleanly, is guarded with smaller push and interrupted resets the prop (#1139)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public Versus keyboard routes on desktop');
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
  expect(Number(await attr(page, 'worker-x'))).toBeGreaterThan(Number(await attr(page, 'player-x')));
  expect(await seatFacing(page, 'p2')).toBe(-1);
  // P2 Grandma walks left toward P1 Boxer.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 320; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  const hpP0 = await hpNow(page, 'player'), px0 = Number(await attr(page, 'player-x'));
  await keyboardPop(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaPop');
  let sawClosedStartup = false;
  for (let i = 0; i < 80; i++) {
    const value = await attr(page, 'worker-umbrella');
    if (value.startsWith('closed@')) { sawClosedStartup = true; break; }
    await page.clock.runFor(4);
  }
  expect(sawClosedStartup, 'the closed umbrella prop shows during P2 startup').toBe(true);
  await shot(page, 'umbrella-pop-versus-p2-facing-left-startup-1366x768-ru.png');
  expect(await waitUmbrella(page, 'worker', 'open@-90:1', 100)).toBe(true);
  await shot(page, 'umbrella-pop-versus-p2-facing-left-contact-1366x768-ru.png');
  await actionClears(page, 'worker');
  await page.clock.runFor(160);
  expect(await hpNow(page, 'player'), 'P2 human Grandma clean hit deals 15 to P1').toBe(hpP0 - 15);
  const cleanPush = Math.abs(Number(await attr(page, 'player-x')) - px0);
  expect(cleanPush, 'clean push is visible').toBeGreaterThan(20);

  // Held standing guard holds the mid canopy for no HP damage and smaller pushback.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  const guardNow = async (): Promise<number> => Number(await page.locator('#player-guard').getAttribute('aria-valuenow'));
  await page.keyboard.down('KeyL');
  await page.clock.runFor(80);
  const hpGuard0 = await hpNow(page, 'player'), pxGuard0 = Number(await attr(page, 'player-x')), guard0 = await guardNow();
  await keyboardPop(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaPop');
  expect(await waitUmbrella(page, 'worker', 'open@-90:1', 100)).toBe(true);
  await shot(page, 'umbrella-pop-versus-p2-guard-block-1366x768-ru.png');
  await actionClears(page, 'worker');
  await page.clock.runFor(250);
  await page.keyboard.up('KeyL');
  expect(await hpNow(page, 'player'), 'standing guard holds the mid canopy without health damage').toBe(hpGuard0);
  expect(await guardNow(), 'guard meter pays the block cost').toBeLessThan(guard0);
  const guardPush = Math.abs(Number(await attr(page, 'player-x')) - pxGuard0);
  expect(guardPush).toBeGreaterThan(5);
  expect(guardPush).toBeLessThan(cleanPush - 5);

  // Interruption: P2 starts the bloom; P1 Boxer's quick jab lands in the windup and clears action + prop.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 175; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  const hpInterrupt = await hpNow(page, 'player');
  await keyboardPop(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaPop');
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyJ');
  let interrupted = false;
  for (let i = 0; i < 60; i++) {
    if (await attr(page, 'worker-action') === '' && await attr(page, 'worker-umbrella') === '') { interrupted = true; break; }
    await page.clock.runFor(8);
  }
  expect(interrupted, 'the Boxer jab interrupts the windup and clears the prop').toBe(true);
  expect(await attr(page, 'worker-umbrella'), 'interrupted action leaves no prop').toBe('');
  expect(await attr(page, 'worker-umbrella-slot'), 'the shared umbrella slot stays owned').toBe('held');
  expect(await hpNow(page, 'player'), 'the interrupted canopy never lands').toBe(hpInterrupt);
  await page.clock.runFor(400);
  await shot(page, 'umbrella-pop-versus-interrupted-1366x768-ru.png');
  // Fresh chord after the interruption still works.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 200 && await gap(page) > 320; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  await keyboardPop(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaPop');
  await actionClears(page, 'worker');
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Umbrella Pop and stage hit, block and whiff in both facings (#1139)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Раскрыть зонт' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('J');
  await expect(row).toContainText('→ › ← + J');
  await page.screenshot({ path: path.join(shots, 'umbrella-pop-guide-entry-1366x768-ru.png') });
  await page.keyboard.press('Escape');
  await page.clock.resume();

  const contactStep = Math.round(0.29 * 120);
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');
  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=grandma&id=grandmaUmbrellaPop&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `grandma:grandmaUmbrellaPop:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      await scrub(contactStep);
      await expect(frame).toHaveAttribute('data-sprite', 'grandmaUmbrellaPop-1');
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 15 damage`).toBe(maxHp - 15);
      if (outcome === 'block') expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
      if (outcome !== 'block') {
        await scrub(contactStep);
        await page.screenshot({ path: path.join(shots, `umbrella-pop-viewer-${outcome}-side-${side}-1366x768-ru.png`) });
      }
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('grandmaUmbrellaPop');
  expect(errors).toEqual([]);
});

test('Umbrella Pop stays framed across required viewports, rotations and English HUD (#1139)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' }, { locale: 'ru' });
  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await walkTo(page, 'KeyD', 320);
    await keyboardPop(page, 'p1');
    await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
    expect(await waitUmbrella(page, 'player', 'open@-90:1', 100)).toBe(true);
    await shot(page, `umbrella-pop-contact-${width}x${height}-game-camera-ru.png`);
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena canvas box exists`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await actionClears(page, 'player');
    await page.clock.runFor(120);
  }
  // English HUD copy on the active contact.
  await page.setViewportSize({ width: 1366, height: 768 });
  const en = await page.context().newPage();
  await en.setViewportSize({ width: 1366, height: 768 });
  en.on('pageerror', error => errors.push(error.message));
  await loadStand(en, { p1: 'grandma', p2: 'boxer' }, { locale: 'en' });
  await walkTo(en, 'KeyD', 320);
  await keyboardPop(en, 'p1');
  await actionBecomes(en, 'player', 'grandmaUmbrellaPop');
  await expect(en.locator('#player-technique')).toContainText('UMBRELLA POP');
  expect(await waitUmbrella(en, 'player', 'open@-90:1', 100)).toBe(true);
  await expect(en.locator('#arena')).toHaveAttribute('data-camera', 'on');
  await en.screenshot({ path: path.join(shots, 'umbrella-pop-contact-game-camera-1366x768-en.png') });
  await en.close();
  // 200% browser zoom on the desktop capture: 683×384 CSS viewport keeps the canopy framed.
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await walkTo(page, 'KeyD', 320);
  await keyboardPop(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  expect(await waitUmbrella(page, 'player', 'open@-90:1', 100)).toBe(true);
  await shot(page, 'umbrella-pop-contact-683x384-200pct-zoom-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('mobile touch panel runs Forward → Back + Light as real fingers at game camera and rotation (#1139)', async ({ page }, info) => {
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
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const touchChord = async (fwdId: number, backId: number, lightId: number) => {
    const forward = await center('right', fwdId), back = await center('left', backId), light = await center('light', lightId);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [back] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [light] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const rightWalk = await center('right', 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rightWalk] });
  for (let i = 0; i < 400 && await gap(page) > 320; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  const hp0 = await hpNow(page, 'worker');
  await touchChord(2, 3, 4);
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  expect(await waitUmbrella(page, 'player', 'open@-90:1', 100)).toBe(true);
  await shot(page, 'umbrella-pop-touch-active-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(160);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 15);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  const right2 = await center('right', 11);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right2] });
  for (let i = 0; i < 300 && await gap(page) > 320; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  const hp1 = await hpNow(page, 'worker');
  await touchChord(12, 13, 14);
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  await actionClears(page, 'player');
  await page.clock.runFor(160);
  expect(await hpNow(page, 'worker')).toBe(hp1 - 15);
  await shot(page, 'umbrella-pop-touch-390x844-game-camera-ru.png');
  expect(errors).toEqual([]);
});

/** Drives a live keyboard Boxer against the production CPU Grandma until her canopy pop opens and resolves. */
async function driveCpuPop(page: Page, capture?: (stage: 'tell' | 'pop' | 'answer') => Promise<void>): Promise<{ sawPop: boolean; blocked: boolean; answered: boolean }> {
  let sawPop = false, ticketStarted = false, ticketBlocked = false, popBlocked = false, answered = false;
  let capturedTell = false, capturedPop = false;
  const down = new Set<string>();
  const set = async (key: string, want: boolean): Promise<void> => {
    if (want && !down.has(key)) { await page.keyboard.down(key); down.add(key); }
    if (!want && down.has(key)) { await page.keyboard.up(key); down.delete(key); }
  };
  const clear = async (): Promise<void> => { for (const key of [...down]) await set(key, false); };
  for (let tick = 0; tick < 1600 && !answered; tick++) {
    const snap = await arena(page).evaluate(el => ({
      phase: el.dataset.phase ?? '', px: Number(el.dataset.playerX ?? 0), wx: Number(el.dataset.workerX ?? 0),
      pAction: el.dataset.playerAction ?? '', wAction: el.dataset.workerAction ?? '',
      pStop: Number(el.dataset.playerStop ?? 0), pReaction: el.dataset.playerReaction ?? '', pBlock: el.dataset.playerBlock ?? '',
      ticket: Number(el.dataset.tickets ?? 0), specialPause: Number(el.dataset.workerSpecialPause ?? 0),
      guard: Number(el.dataset.playerGuard ?? 100),
    }));
    if (snap.phase !== 'fighting') break;
    // Free Practice can stage the pair already inside the short canopy band; a far
    // Story opening instead first answers the ranged Ticket before closing in.
    if (tick === 0 && Math.abs(snap.wx - snap.px) <= 440) { ticketStarted = true; ticketBlocked = true; }
    if (!sawPop) {
      if (!ticketStarted) {
        // Let the production CPU open with Ticket No. 111, then raise the guard to answer it.
        if (snap.wAction === 'grandmaTicket' || snap.ticket > 0) ticketStarted = true;
        await clear();
      } else if (!ticketBlocked) {
        // Hold the guard through the ticket block and the shared reuse pause; the
        // high guard also makes the CPU close in on foot without starting a special.
        await clear();
        await set('KeyL', true);
        if (snap.guard < 100) ticketBlocked = true;
      } else {
        const gapNow = Math.abs(snap.wx - snap.px);
        // Guard through the reuse pause; release just early enough to be walking in
        // when the pause expires without closing below the short canopy band.
        const approachWindow = Math.max(0, Math.min(0.12, (gapNow - 165) / 355));
        if (snap.specialPause > approachWindow) {
          await clear();
          await set('KeyL', true);
        } else if (snap.wAction !== 'grandmaUmbrellaPop') {
          await clear();
          await set(snap.wx > snap.px ? 'KeyD' : 'KeyA', true);
        }
      }
    } else if (!popBlocked) {
      await clear();
      await set('KeyL', true);
    } else if (!answered) {
      await clear();
      const canAct = snap.pAction === '' && snap.pReaction === '' && snap.pStop === 0;
      if (canAct) {
        await set('KeyM', true);
        await page.clock.runFor(20);
        await set('KeyM', false);
      }
    }
    if (sawPop && !popBlocked) {
      const guardNow = await page.locator('#player-guard').getAttribute('aria-valuenow');
      if ((snap.pReaction === 'guard' || snap.pBlock.startsWith('impact')) && guardNow !== null && Number(guardNow) < 100) popBlocked = true;
    }
    await page.clock.runFor(20);
    if (!sawPop && (await attr(page, 'worker-action')) === 'grandmaUmbrellaPop') sawPop = true;
    const umbrella = sawPop ? await attr(page, 'worker-umbrella') : '';
    if (umbrella && !capturedTell && umbrella.startsWith('closed@')) {
      capturedTell = true;
      await capture?.('tell');
    }
    if (umbrella === 'open@-90:1' && !capturedPop) {
      capturedPop = true;
      await capture?.('pop');
    }
    if (sawPop && await hpNow(page, 'worker') < 90) {
      answered = true;
      await capture?.('answer');
    }
  }
  await clear();
  return { sawPop, blocked: popBlocked, answered };
}

test('public Story queue at mfc-queue: live player blocks the named CPU Grandma Umbrella Pop and answers in the opening on both profiles (#1139)', async ({ page }, info) => {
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
    const result = await driveCpuPop(page, async stage => {
      const label = stage === 'pop' ? 'block' : stage;
      const filename = `umbrella-pop-story-queue-cpu-${difficulty}-${label}-1366x768-ru.png`;
      await page.screenshot({ path: path.join(shots, filename) });
    });
    expect(result.sawPop, `${difficulty}: named CPU starts Umbrella Pop at mfc-queue`).toBe(true);
    expect(result.blocked, `${difficulty}: the live player guard answers the canopy pulse`).toBe(true);
    expect(result.answered, `${difficulty}: the player lands a normal answer in the opening`).toBe(true);
    expect(errors).toEqual([]);
  }
});

test('Free Practice offers Umbrella Pop for the human trainee and the named CPU dummy in both roles (#1139)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Free Practice route');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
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
  // The active CPU dummy policy answers a closing, unguarded trainee with the named
  // Umbrella Pop; the human guard holds the canopy and answers in the fold-away recovery.
  const cpuResult = await driveCpuPop(page, async stage => {
    const label = stage === 'pop' ? 'block' : stage;
    const filename = `umbrella-pop-free-practice-cpu-${label}-1366x768-ru.png`;
    await page.screenshot({ path: path.join(shots, filename) });
  });
  expect(cpuResult.sawPop, 'the active Free Practice CPU dummy runs the named grandma Umbrella Pop policy').toBe(true);
  expect(cpuResult.blocked, 'the Free Practice guard holds the CPU canopy').toBe(true);
  expect(cpuResult.answered, 'the Free Practice trainee answers the CPU canopy during its recovery').toBe(true);
  // Free Practice deliberately keeps the arena camera off; the screenshots record the practice surface.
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
  for (let i = 0; i < 200 && await gap(page) > 320; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(30);
    await page.keyboard.up('KeyD');
  }
  await keyboardPop(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPop');
  expect(await waitUmbrella(page, 'player', 'open@-90:1', 100)).toBe(true);
  await page.screenshot({ path: path.join(shots, 'umbrella-pop-free-practice-human-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});
