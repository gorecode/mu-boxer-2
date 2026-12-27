import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Belly Shove («Пузом вперёд», #1123) on real browser hosts at the game camera
 * (`data-camera="on"` on non-training DEV stand, public two-human Versus and the
 * Story finale): real keyboard, emulated-pad and touch Back → Forward + Light
 * starts in both facings; one -12 belly contact and smaller guard push; whiff,
 * startup interruption and refused inputs; neutral Light's ordinary hands; the
 * Animation Viewer's hit/block/whiff scenes; and the named CPU in the Story
 * office with its preserved epilogue route.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1123');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const text = (await page.locator(`#${seat}-hp`).innerText()).split('/')[0]!.trim();
  return Number(text);
};

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };

const settings = (page: Page, options: { locale?: 'ru' | 'en' } = {}): Promise<void> =>
  page.addInitScript(({ locale, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', p1: P1_KEYS, p2: P2_KEYS }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { locale?: 'ru' | 'en' } = {}): Promise<void> {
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
  for (let i = 0; i < 600 && (closer ? await gap(page) > stop : await gap(page) < stop); i++) await page.clock.runFor(40);
  await page.keyboard.up(key);
  await page.clock.runFor(200);
}

/** Real keyboard Back → Forward + Light on the chosen human seat, relative to its facing. */
async function keyboardShove(page: Page, options: { seat?: 'p1' | 'p2'; forwardHeld?: boolean } = {}): Promise<void> {
  const seat = options.seat ?? 'p1';
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await arena(page).getAttribute(`data-${meSeat}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing)
    : (Number(await attr(page, `${otherSeat}-x`)) >= Number(await attr(page, `${meSeat}-x`)) ? 1 : -1);
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const lightKey = seat === 'p1' ? 'KeyJ' : 'Digit1';
  await page.keyboard.down(backKey);
  await page.clock.runFor(40);
  await page.keyboard.up(backKey);
  await page.clock.runFor(40);
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(40);
  if (!options.forwardHeld) await page.keyboard.up(fwdKey);
  await page.clock.runFor(30);
  await page.keyboard.down(lightKey);
  await page.clock.runFor(30);
  await page.keyboard.up(lightKey);
  if (options.forwardHeld) await page.keyboard.up(fwdKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 200 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string, pose?: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const celAttr = await arena(page).getAttribute(`data-${seat}-cel`);
    const phaseOk = celAttr === null ? await attr(page, `${seat}-action`) === 'banditBellyShove' : celAttr === phase;
    if (phaseOk && (pose === undefined || await attr(page, `${seat}-pose`) === pose)) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`the ${phase} cel never showed for the shot ${name}`);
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
});

test('non-training stand at game camera: keyboard chord lands one -12 belly hit, keeps Light hands and stays punishable on whiff (#1123)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and game-camera evidence on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  await walkTo(page, 'KeyD', 165);
  expect(await gap(page)).toBeLessThanOrEqual(175);

  const hp0 = await hpNow(page, 'worker');
  const root0 = Number(await attr(page, 'player-x'));
  await keyboardShove(page);
  await actionBecomes(page, 'player', 'banditBellyShove');
  await expect(page.locator('#player-technique')).toContainText('ПУЗОМ ВПЕРЁД');

  await celShot(page, 'player', 'windup', 'belly-shove-load-p1-game-camera-1366x768-ru.png', '1');
  await celShot(page, 'player', 'active', 'belly-shove-contact-p1-game-camera-1366x768-ru.png', '2');
  await expect(arena(page)).toHaveAttribute('data-player-contacts', '0');
  expect(['light', ''], `defender reacts standing (never knocked down)`).toContain(await attr(page, 'worker-reaction'));
  await celShot(page, 'player', 'recovery', 'belly-shove-recovery-p1-game-camera-1366x768-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(250);

  expect(await hpNow(page, 'worker'), 'one clean belly hit takes exactly 12 HP').toBe(hp0 - 12);
  const advanced = Number(await attr(page, 'player-x')) - root0;
  expect(advanced, 'the calibrated small root step moves forward measurably').toBeGreaterThan(10);
  expect(advanced, 'the calibrated small root step stays bounded').toBeLessThan(26);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  await page.screenshot({ path: path.join(shots(), 'belly-shove-aftermath-p1-game-camera-1366x768-ru.png') });

  // Neutral Light keeps its ordinary hand alternation after the special.
  await walkTo(page, 'KeyD', 165);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(hp0 - 12 - 9);
  await walkTo(page, 'KeyD', 165);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'banditFarStraight');
  await actionClears(page, 'player');

  // Refused chords on real keyboard: held Block, and Down+Light priority stays crouching straight.
  await walkTo(page, 'KeyD', 170);
  await page.keyboard.down('KeyL');
  await page.clock.runFor(60);
  await keyboardShove(page);
  await page.clock.runFor(300);
  expect(await attr(page, 'player-action')).not.toBe('banditBellyShove');
  await page.keyboard.up('KeyL');
  await page.clock.runFor(100);

  await keyboardShove(page);
  // Run Down variant separately on a fresh state: hold Down on press after taps.
  await actionClears(page, 'player');
  await walkTo(page, 'KeyD', 170);
  const back = 'KeyA', fwd = 'KeyD';
  await page.keyboard.down(back); await page.clock.runFor(40); await page.keyboard.up(back); await page.clock.runFor(40);
  await page.keyboard.down(fwd); await page.clock.runFor(40); await page.keyboard.up(fwd); await page.clock.runFor(30);
  await page.keyboard.down('KeyS'); await page.clock.runFor(20);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'banditLowStraight');
  expect(await attr(page, 'player-action')).toBe('banditLowStraight');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(100);

  // Far whiff outside the short reach completes without damage.
  await walkTo(page, 'KeyA', 340, false);
  expect(await gap(page)).toBeGreaterThanOrEqual(310);
  const hpW0 = await hpNow(page, 'worker');
  await keyboardShove(page);
  await actionBecomes(page, 'player', 'banditBellyShove');
  await celShot(page, 'player', 'active', 'belly-shove-whiff-active-game-camera-1366x768-ru.png', '2');
  await celShot(page, 'player', 'recovery', 'belly-shove-whiff-recovery-game-camera-1366x768-ru.png', '3');
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  expect(await hpNow(page, 'worker'), 'far shove whiffs with zero damage').toBe(hpW0);
  expect(errors).toEqual([]);
});

test('non-training stand at game camera: emulated pad Back → Forward + Light lands the same belly contact (#1123)', async ({ page }, info) => {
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
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });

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

  // Pad D-pad Right (15) walks in; D-pad Left (14) → Right (15) + Light (0) starts Belly Shove.
  await padButton(15, true);
  for (let i = 0; i < 300 && await gap(page) > 165; i++) await page.clock.runFor(40);
  await padButton(15, false);
  await page.clock.runFor(250);
  const hp0 = await hpNow(page, 'worker');

  await padButton(14, true); await page.clock.runFor(40); await padButton(14, false); await page.clock.runFor(40);
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(30);
  await padButton(0, true); await page.clock.runFor(30); await padButton(0, false);
  await actionBecomes(page, 'player', 'banditBellyShove');
  await celShot(page, 'player', 'active', 'belly-shove-pad-contact-game-camera-1366x768-ru.png', '2');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 12);
  expect(errors).toEqual([]);
});

test('non-training stand at game camera: named CPU starts Belly Shove and keyboard lead kick interrupts its windup (#1123)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'CPU pressure and interrupt witness on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'boxer', p2: 'bandit' });
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');

  // Pure walking crowding (no human attack buttons) so the human is free to interrupt the moment the shove opens.
  let found = false;
  let towardKey = '';
  for (let tick = 0; tick < 1600 && !found; tick++) {
    const workerAction = await attr(page, 'worker-action');
    if (workerAction === 'banditBellyShove') { found = true; break; }
    const toB = Number(await attr(page, 'worker-x')) > Number(await attr(page, 'player-x')) ? 'KeyD' : 'KeyA';
    if (tick % 36 < 24 && await gap(page) > 142) {
      if (towardKey !== toB) {
        if (towardKey) await page.keyboard.up(towardKey);
        await page.keyboard.down(toB);
        towardKey = toB;
      }
      await page.clock.runFor(8);
    } else {
      if (towardKey) { await page.keyboard.up(towardKey); towardKey = ''; }
      await page.clock.runFor(8);
    }
  }
  if (towardKey) await page.keyboard.up(towardKey);
  expect(found, 'named CPU Bandit starts Belly Shove at game camera on non-training stand').toBe(true);
  const hpBandit0 = await hpNow(page, 'worker');
  expect(await attr(page, 'worker-cel'), 'shove caught inside its windup startup').toBe('windup');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots(), 'belly-shove-cpu-windup-before-interrupt-game-camera-1366x768-ru.png') });

  // Interrupt the remaining windup with a real keyboard lead kick (0.08 s startup vs 0.16 s shove windup).
  await page.keyboard.down('KeyN');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyN');
  let reachedActive = false;
  for (let i = 0; i < 90; i++) {
    if ((await attr(page, 'worker-action')) === 'banditBellyShove' && (await attr(page, 'worker-cel')) === 'active') reachedActive = true;
    await page.clock.runFor(12);
  }
  expect(reachedActive, 'the interrupted startup never reaches its active belly contact').toBe(false);
  expect(await hpNow(page, 'worker'), 'the interrupting kick damages Bandit').toBeLessThan(hpBandit0);
  await page.screenshot({ path: path.join(shots(), 'belly-shove-cpu-interrupted-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Versus two-human seats: clean hit, P2 guard pushback and P2 human chord at game camera in both facings (#1123)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public Versus keyboard routes on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));

  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'bandit');
  expect(Number(await attr(page, 'worker-x'))).toBeGreaterThan(Number(await attr(page, 'player-x')));
  await walkTo(page, 'KeyD', 165);

  // Clean belly contact on human P2 Boxer (idle on keyboard).
  const hpW0 = await hpNow(page, 'worker'), wxClean0 = Number(await attr(page, 'worker-x'));
  await keyboardShove(page, { seat: 'p1' });
  await actionBecomes(page, 'player', 'banditBellyShove');
  await celShot(page, 'player', 'active', 'belly-shove-versus-p1-clean-contact-game-camera-1366x768-ru.png', '2');
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  expect(await hpNow(page, 'worker')).toBe(hpW0 - 12);
  const cleanPush = Math.abs(Number(await attr(page, 'worker-x')) - wxClean0);
  expect(cleanPush).toBeGreaterThan(25);

  // P2 holds standing block on real keyboard (Digit5): belly mid is blocked with smaller pushback.
  await walkTo(page, 'KeyD', 165);
  await page.keyboard.down('Digit5');
  await page.clock.runFor(80);
  const hpBlock0 = await hpNow(page, 'worker'), wxBlock0 = Number(await attr(page, 'worker-x'));
  await keyboardShove(page, { seat: 'p1' });
  await actionBecomes(page, 'player', 'banditBellyShove');
  await celShot(page, 'player', 'active', 'belly-shove-versus-p1-guard-contact-game-camera-1366x768-ru.png', '2');
  await actionClears(page, 'player');
  await page.clock.runFor(350);
  await page.keyboard.up('Digit5');
  expect(await hpNow(page, 'worker'), 'standing guard holds the belly shove for 0 HP damage').toBe(hpBlock0);
  const guardPush = Math.abs(Number(await attr(page, 'worker-x')) - wxBlock0);
  expect(guardPush).toBeGreaterThan(5);
  expect(guardPush, `guard push (${guardPush.toFixed(1)}) smaller than clean push (${cleanPush.toFixed(1)})`).toBeLessThan(cleanPush - 8);

  // Second match: human P2 Bandit facing left on keyboard vs human P1 Boxer.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-quit')).toBeVisible();
  await page.locator('#versus-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-bandit').click();
  await page.locator('#versus-ready-p2').click();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 150; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'bandit');
  expect(Number(await attr(page, 'worker-x'))).toBeGreaterThan(Number(await attr(page, 'player-x')));
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();

  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 120 && await gap(page) > 165; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(200);
  const hpP0 = await hpNow(page, 'player');
  await keyboardShove(page, { seat: 'p2' });
  await actionBecomes(page, 'worker', 'banditBellyShove');
  await celShot(page, 'worker', 'active', 'belly-shove-versus-p2-clean-contact-game-camera-1366x768-ru.png', '2');
  await actionClears(page, 'worker');
  await page.clock.runFor(250);
  expect(await hpNow(page, 'player'), 'human P2 Bandit belly shove deals 12 to P1').toBe(hpP0 - 12);
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Belly Shove and stage hit, block, whiff in both facings (#1123)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Пузом вперёд' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('J');
  await page.keyboard.press('Escape');
  await page.clock.resume();

  const contactStep = Math.round(0.19 * 120);
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');

  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=bandit&id=banditBellyShove&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `bandit:banditBellyShove:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      await scrub(contactStep);
      await expect(frame).toHaveAttribute('data-sprite', 'banditBellyShove-2');
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 12 damage`).toBe(maxHp - 12);
      if (outcome === 'block') {
        expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
        expect(Number(await frame.getAttribute('data-target-guard'))).toBeLessThan(100);
      }
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
      if (outcome !== 'block') {
        await scrub(contactStep);
        await page.screenshot({ path: path.join(shots(), `belly-shove-viewer-${outcome}-side-${side}-1366x768-ru.png`) });
      }
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('banditBellyShove');
  expect(errors).toEqual([]);
});

test('Belly Shove stays framed at game camera across required viewports and orientation changes (#1123)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' }, { locale: 'ru' });
  await walkTo(page, 'KeyD', 165);

  // Already-open portrait screen rotates to landscape first, then cycles the required sizes.
  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await walkTo(page, 'KeyD', 170);
    await keyboardShove(page);
    await actionBecomes(page, 'player', 'banditBellyShove');
    await celShot(page, 'player', 'active', `belly-shove-contact-${width}x${height}-game-camera-ru.png`, '2');
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena canvas box exists`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await actionClears(page, 'player');
  }
  expect(errors).toEqual([]);
});

test('English HUD names Belly Shove on its active game-camera contact (#1123)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on desktop');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' }, { locale: 'en' });
  await walkTo(page, 'KeyD', 165);
  await keyboardShove(page);
  await actionBecomes(page, 'player', 'banditBellyShove');
  await expect(page.locator('#player-technique')).toContainText('BELLY SHOVE');
  await celShot(page, 'player', 'active', 'belly-shove-contact-game-camera-1366x768-en.png', '2');
  expect(errors).toEqual([]);
});

test('real Story finale host runs named CPU Belly Shove at mfc-manager-office and preserves win → epilogue (#1123)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on desktop');
  test.setTimeout(480_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'bandit' }));
  });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'bandit');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();

  let found = false;
  for (let tick = 0; tick < 1800 && !found; tick++) {
    const px = Number(await attr(page, 'player-x')), wx = Number(await attr(page, 'worker-x'));
    const toBandit = wx > px ? 'KeyD' : 'KeyA';
    if (await attr(page, 'worker-action') === '' && await attr(page, 'player-action') === '' && Math.abs(wx - px) > 160) {
      await page.keyboard.down(toBandit);
      await page.clock.runFor(40);
      await page.keyboard.up(toBandit);
    } else {
      // Stand within Bandit's crowding band without striking, so the named CPU chooses Belly Shove.
      await page.clock.runFor(16);
    }
    found = (await attr(page, 'worker-action')) === 'banditBellyShove';
  }
  expect(found, 'named Bandit CPU in the real Story finale starts Belly Shove').toBe(true);
  await celShot(page, 'worker', 'active', 'belly-shove-story-cpu-active-mfc-manager-office-game-camera-1366x768-ru.png');

  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'belly-shove-story-win-1366x768-ru.png') });
  await page.locator('#fight-continue').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'epilogue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  await page.screenshot({ path: path.join(shots(), 'belly-shove-story-epilogue-1366x768-ru.png') });
  expect(duration('epilogue')).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('touch panel on non-training stand runs Back → Forward + Light as real fingers at game camera (#1123)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('bandit');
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

  const touchChord = async (backId: number, fwdId: number, lightId: number) => {
    const back = await center('left', backId), forward = await center('right', fwdId), light = await center('light', lightId);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [back] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [light] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  const rightWalk = await center('right', 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rightWalk] });
  for (let i = 0; i < 400 && await gap(page) > 165; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);

  const hp0 = await hpNow(page, 'worker');
  await touchChord(2, 3, 4);
  await actionBecomes(page, 'player', 'banditBellyShove');
  await celShot(page, 'player', 'active', 'belly-shove-touch-active-360x800-game-camera-ru.png', '2');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 12);
  await page.screenshot({ path: path.join(shots(), 'belly-shove-touch-360x800-game-camera-ru.png') });

  // Rotate/resize the already-open touch screen to 390x844 and repeat the touch chord.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  const right2 = await center('right', 11);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right2] });
  for (let i = 0; i < 300 && await gap(page) > 170; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  const hp1 = await hpNow(page, 'worker');
  await touchChord(12, 13, 14);
  await actionBecomes(page, 'player', 'banditBellyShove');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker')).toBe(hp1 - 12);
  await page.screenshot({ path: path.join(shots(), 'belly-shove-touch-390x844-game-camera-ru.png') });
  expect(errors).toEqual([]);
});

test('fighter silhouette and basic contact matchup check: Boxer vs standing unguarded Bandit with documented low/kick answers (#1123)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop game-camera silhouette and contact check');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'bandit');
  expect(Number(await attr(page, 'player-x'))).toBeLessThan(Number(await attr(page, 'worker-x')));

  await walkTo(page, 'KeyD', 160);
  expect(Number(await attr(page, 'worker-y'))).toBe(0);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  await expect(arena(page)).toHaveAttribute('data-worker-action', '');
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'false');
  await page.screenshot({ path: path.join(shots(), 'silhouette-matchup-standing-idle-1366x768-ru.png') });

  // Bandit's approved standing silhouette crown is 370.9 world px; since #1134 Boxer's close standing Light
  // calibrates to the approved boxer-8 body jab against the short standing opponents and lands on his body.
  const hpIdle = await hpNow(page, 'worker');
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'jab');
  await page.clock.runFor(95);
  await page.screenshot({ path: path.join(shots(), 'silhouette-close-jab-contact-1366x768-ru.png') });
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  const hpAfterJab = await hpNow(page, 'worker');
  expect(hpAfterJab, 'calibrated close standing jab reaches standing Bandit for 9 damage').toBe(hpIdle - 9);

  // Readable basic mid leg route (KeyN leadKick, bottom 285..420) reaches Bandit's mid band for its catalog 15 damage.
  await walkTo(page, 'KeyD', 160);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'leadKick');
  await page.clock.runFor(95);
  await page.screenshot({ path: path.join(shots(), 'silhouette-lead-kick-contact-1366x768-ru.png') });
  await actionClears(page, 'player');
  await page.clock.runFor(250);
  expect(await hpNow(page, 'worker'), 'standing lead kick reaches standing Bandit at close range').toBe(hpAfterJab - 15);

  // Different height: KeyS+KeyJ low body strike (bottom 153..223, level low) also reaches standing Bandit.
  await walkTo(page, 'KeyD', 160);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'low');
  await page.clock.runFor(185);
  await page.screenshot({ path: path.join(shots(), 'silhouette-low-strike-contact-1366x768-ru.png') });
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  const hpAfterLow = await hpNow(page, 'worker');
  expect(hpAfterLow, 'low strike reaches Bandit for its catalog 11 damage').toBe(hpAfterJab - 15 - 11);

  // Out-of-range attempts beyond every basic strike's reach (and step) confirm misses without damage.
  await walkTo(page, 'KeyA', 500, false);
  expect(await gap(page)).toBeGreaterThanOrEqual(490);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  await page.keyboard.down('KeyS'); await page.clock.runFor(50);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  expect(await hpNow(page, 'worker'), 'out-of-range low and kick attempts miss cleanly').toBe(hpAfterLow);
  await page.screenshot({ path: path.join(shots(), 'silhouette-out-of-range-miss-1366x768-ru.png') });
  expect(errors).toEqual([]);
});
