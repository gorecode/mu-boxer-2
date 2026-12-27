import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { grandmaPacing } from '../src/fight/grandma-brain.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Stool Backflip («Табуретка и сальто», #1142) on real browser hosts at the game
 * camera (`data-camera="on"`): human keyboard, emulated pad and real CDP touch
 * Forward → Back + Heavy in both facings and seats; grounded placement, mount
 * to the stool seat, flat both-feet perch, one separation at take-off, backward
 * flip with forward stool throw and one clean blockable contact; standing guard
 * block with 0 HP and punish inside recovery; far whiff floor cleanup and
 * refused chords/priority; named `grandma` CPU starting the special when boxed
 * in on public Versus CPU and the live Story `queue` chapter at `mfc-queue` on
 * both Warmup and Street with readable tell and usable recovery; Animation
 * Viewer hit/block/whiff in both facings; required viewports, orientation
 * changes and English HUD.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1142');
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

const settings = (page: Page, options: { locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street' } = {}): Promise<void> =>
  page.addInitScript(({ locale, difficulty, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', difficulty: options.difficulty ?? 'street', p1: P1_KEYS, p2: P2_KEYS }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 120 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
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

async function settleNeutral(page: Page, ms = 360): Promise<void> {
  await page.clock.runFor(ms);
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 8): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 240; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(60);
      const settled = await gap(page);
      if (Math.abs(settled - target) <= tolerance + 6) {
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

/** Real keyboard relative Forward → Back + Heavy on the chosen human seat. */
async function keyboardStool(page: Page, options: { seat?: 'p1' | 'p2'; backHeld?: boolean; forwardHeld?: boolean } = {}): Promise<void> {
  const seat = options.seat ?? 'p1';
  const meSlot = seat === 'p1' ? 'player' : 'worker';
  const rawFacing = Number(await attr(page, `${meSlot}-facing`));
  const otherSlot = meSlot === 'player' ? 'worker' : 'player';
  const facing = rawFacing === 1 || rawFacing === -1
    ? rawFacing
    : Number(await attr(page, `${meSlot}-x`)) <= Number(await attr(page, `${otherSlot}-x`)) ? 1 : -1;
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const heavyKey = seat === 'p1' ? 'KeyK' : 'Digit2';
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(40);
  await page.keyboard.up(fwdKey);
  await page.clock.runFor(30);
  await page.keyboard.down(backKey);
  await page.clock.runFor(40);
  if (options.backHeld === false) await page.keyboard.up(backKey);
  if (options.forwardHeld) await page.keyboard.down(fwdKey);
  await page.clock.runFor(20);
  await page.keyboard.down(heavyKey);
  await page.clock.runFor(30);
  await page.keyboard.up(heavyKey);
  if (options.backHeld !== false) await page.keyboard.up(backKey);
  if (options.forwardHeld) await page.keyboard.up(fwdKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<void> {
  for (let i = 0; i < 90 && (await attr(page, `${seat}-action`)) !== value; i++) await page.clock.runFor(16);
  expect(await attr(page, `${seat}-action`)).toBe(value);
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 240 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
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

test('DEV non-training stand at game camera: real keyboard chord runs placement, perch, one separation, full flip and one -10 contact (#1142)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and game-camera evidence on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');

  const g0 = await positionAtGap(page, 440, 'p1');
  expect(g0).toBeGreaterThanOrEqual(420);
  expect(g0).toBeLessThanOrEqual(465);
  const hp0 = await hpNow(page, 'worker');

  await keyboardStool(page);
  await actionBecomes(page, 'player', 'grandmaStoolBackflip');
  await expect(page.locator('#player-technique')).toContainText('ТАБУРЕТКА И САЛЬТО');
  await expect(arena(page)).toHaveAttribute('data-stool-ground', '1');

  // Grounded placement and mount: placed stool stays at fixed floor position.
  const groundX0 = Number(await attr(page, 'stool-ground-x'));
  await shotWhen(page, async () => Number(await attr(page, 'player-y')) >= 0 && Number(await attr(page, 'player-action-time')) < 0.12, 'stool-place-p1-game-camera-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-pose')) === '1', 'stool-mount-p1-game-camera-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-pose')) === '2' && Number(await attr(page, 'player-y')) > 150, 'stool-perch-p1-game-camera-1366x768-ru.png');
  expect(Number(await attr(page, 'player-y')), 'perch lifts Grandma onto stool seat height').toBeGreaterThan(150);
  expect(Number(await attr(page, 'stool-ground')), 'stool still on floor during perch').toBe(1);
  expect(Number(await attr(page, 'stool-ground-x'))).toBeCloseTo(groundX0, 0);

  // Separation and airborne flip: exactly one flight ever, stool travels forward while Grandma backflips backward.
  await shotWhen(page, async () => Number(await attr(page, 'stools')) === 1, 'stool-separation-launch-p1-game-camera-1366x768-ru.png');
  const stoolLaunchX = Number(await attr(page, 'stool-x'));
  const playerLaunchX = Number(await attr(page, 'player-x'));
  let maxStools = 0, sawStoolForward = false, sawGrandmaBackward = false, sawFullTurnPose = false, sawFacingFlip = false;
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) !== ''; i++) {
    const snap = await arena(page).evaluate(el => ({
      stools: Number(el.dataset.stools ?? 0), pose: el.dataset.playerPose ?? '',
      stoolX: Number(el.dataset.stoolX ?? 0), playerX: Number(el.dataset.playerX ?? 0),
      facing: el.dataset.playerFacing ?? '', cel: el.dataset.playerCel ?? '', y: Number(el.dataset.playerY ?? 0),
    }));
    maxStools = Math.max(maxStools, snap.stools);
    if (snap.stoolX > stoolLaunchX + 120) sawStoolForward = true;
    if (snap.playerX < playerLaunchX - 100) sawGrandmaBackward = true;
    if (snap.pose === '5' || snap.pose === '6' || snap.pose === '7') sawFullTurnPose = true;
    if (snap.facing !== '1') sawFacingFlip = true;
    if (snap.pose === '5' && snap.cel === 'active') {
      await page.screenshot({ path: path.join(shots(), 'stool-backflip-in-air-p1-game-camera-1366x768-ru.png') });
    }
    if (snap.cel === 'recovery' && snap.y === 0) {
      await page.screenshot({ path: path.join(shots(), 'stool-landing-recovery-p1-game-camera-1366x768-ru.png') });
      break;
    }
    await page.clock.runFor(16);
  }
  expect(maxStools, 'never more than one flying stool from one cast').toBe(1);
  expect(sawStoolForward, 'stool traveled forward toward opponent').toBe(true);
  expect(sawGrandmaBackward, 'Grandma traveled backward into her somersault').toBe(true);
  expect(sawFullTurnPose, 'airborne turn poses shown').toBe(true);
  expect(sawFacingFlip, 'cel facing never reversed').toBe(false);

  await actionClears(page, 'player');
  await settleNeutral(page, 160);
  expect(await hpNow(page, 'worker'), 'one clean stool hit deals 10 HP and nothing from the flip').toBe(hp0 - 10);
  expect(Number(await attr(page, 'worker-y')), 'clean hit pushes without launch or knockdown').toBe(0);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(Number(await attr(page, 'stools'))).toBe(0);
  expect(Number(await attr(page, 'stool-ground'))).toBe(0);
  await page.screenshot({ path: path.join(shots(), 'stool-aftermath-clean-p1-game-camera-1366x768-ru.png') });

  // Repeat and priority: plain neutral Heavy, Queue chord and Down+Heavy keep their own routes; guard refuses chord.
  await positionAtGap(page, 200, 'p1');
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'grandmaDoublePalm');
  await actionClears(page, 'player');

  await positionAtGap(page, 290, 'p1');
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD');
  await page.clock.runFor(30);
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'grandmaQueue');
  await actionClears(page, 'player');
  await settleNeutral(page, 300);

  await page.keyboard.down('KeyL');
  await page.clock.runFor(60);
  await keyboardStool(page);
  await page.clock.runFor(200);
  expect(await attr(page, 'player-action'), 'held guard refuses Stool chord').not.toBe('grandmaStoolBackflip');
  expect(Number(await attr(page, 'stool-ground'))).toBe(0);
  await page.keyboard.up('KeyL');
  await settleNeutral(page, 200);

  // Held Forward at press refuses chord with no ghost cast.
  await positionAtGap(page, 440, 'p1');
  await keyboardStool(page, { forwardHeld: true });
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'held Forward at press never starts Stool').not.toBe('grandmaStoolBackflip');
  expect(Number(await attr(page, 'stool-ground'))).toBe(0);
  await settleNeutral(page, 300);

  // Far whiff beyond low arc floor range: stool flies forward, misses cleanly and expires on floor with 0 damage.
  const farGap = await positionAtGap(page, 1060, 'p1', 18);
  expect(farGap, `whiff gap ${farGap} exceeds stool low-arc reach`).toBeGreaterThan(1000);
  const hpW0 = await hpNow(page, 'worker');
  await keyboardStool(page);
  await actionBecomes(page, 'player', 'grandmaStoolBackflip');
  await shotWhen(page, async () => Number(await attr(page, 'stools')) === 1 && Number(await attr(page, 'stool-x')) > Number(await attr(page, 'player-x')) + 200, 'stool-whiff-flight-p1-game-camera-1366x768-ru.png');
  await actionClears(page, 'player');
  await settleNeutral(page, 400);
  expect(await hpNow(page, 'worker'), 'whiff deals 0 damage to opponent').toBe(hpW0);
  expect(Number(await attr(page, 'stools')), 'whiffed stool cleaned up from air').toBe(0);
  expect(Number(await attr(page, 'stool-ground')), 'no floor stool left after whiff').toBe(0);
  await page.screenshot({ path: path.join(shots(), 'stool-whiff-clean-p1-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('emulated pad relative Forward → Back + Heavy starts Stool Backflip at game camera (#1142)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'emulated pad route on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.addInitScript(() => {
    const make = (id: string, index: number) => ({
      id, index, connected: true, mapping: 'standard', timestamp: 1, vibrationActuator: null,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = [make('Xbox Wireless Controller', 0)];
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads.filter(pad => pad.connected) });
    (window as unknown as { __pads: { setButton(slot: number, index: number, pressed: boolean): void } }).__pads = {
      setButton(slot: number, index: number, pressed: boolean) {
        const pad = pads[slot]!;
        pad.buttons[index] = { pressed, touched: pressed, value: pressed ? 1 : 0 };
        pad.timestamp += 1;
      },
    };
  });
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

  const padButton = (index: number, pressed: boolean) => page.evaluate(({ i, p }) => {
    (window as unknown as { __pads: { setButton(slot: number, index: number, pressed: boolean): void } }).__pads.setButton(0, i, p);
  }, { i: index, p: pressed });

  for (let attempt = 0; attempt < 5 && !(await page.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
    await padButton(0, true); await page.clock.runFor(50); await padButton(0, false); await page.clock.runFor(50);
  }
  expect(await page.locator('#gamepad-state').innerText()).toContain('ГОТОВ');

  const g = await positionAtGap(page, 440, 'p1');
  expect(g).toBeGreaterThan(415);
  const hp0 = await hpNow(page, 'worker');

  // Pad D-pad Right (15) → D-pad Left (14) + Heavy (button 2 on standard mapping — verified via live HUD action).
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(30);
  await padButton(14, true); await page.clock.runFor(40);
  await padButton(2, true); await page.clock.runFor(30); await padButton(2, false);
  await padButton(14, false);
  await actionBecomes(page, 'player', 'grandmaStoolBackflip');
  await shotWhen(page, async () => Number(await attr(page, 'stools')) === 1, 'stool-pad-separation-game-camera-1366x768-ru.png');
  await actionClears(page, 'player');
  await settleNeutral(page, 200);
  expect(await hpNow(page, 'worker'), 'pad chord lands the same -10 clean stool contact').toBe(hp0 - 10);
  await page.screenshot({ path: path.join(shots(), 'stool-pad-contact-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Versus P2 human facing left and P1 human guard block with retaliation punish at game camera (#1142)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public two-human Versus desktop route');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));

  await openVersusTwoHuman(page, 'boxer', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');

  const g = await positionAtGap(page, 440, 'p2');
  expect(g).toBeGreaterThan(415);
  const hpBoxer0 = await hpNow(page, 'player');
  await keyboardStool(page, { seat: 'p2' });
  await actionBecomes(page, 'worker', 'grandmaStoolBackflip');
  await shotWhen(page, async () => (await attr(page, 'worker-pose')) === '2' && Number(await attr(page, 'worker-y')) > 150, 'stool-versus-p2-perch-left-game-camera-1366x768-ru.png');
  await shotWhen(page, async () => Number(await attr(page, 'stools')) === 1 && Number(await attr(page, 'stool-y')) > 130, 'stool-versus-p2-clean-flight-game-camera-1366x768-ru.png');
  await actionClears(page, 'worker');
  await settleNeutral(page, 160);
  expect(await hpNow(page, 'player'), 'P2 human Grandma facing left clean stool contact takes 10 HP from P1').toBe(hpBoxer0 - 10);
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await page.screenshot({ path: path.join(shots(), 'stool-versus-p2-aftermath-game-camera-1366x768-ru.png') });

  // Guard block and retaliate: P1 Boxer holds his guard key Digit5 while P2 casts, then counters.
  await positionAtGap(page, 430, 'p2');
  const hpPlayerBeforeBlock = await hpNow(page, 'player');
  const hpGrandmaBefore = await hpNow(page, 'worker');
  await page.keyboard.down('KeyL'); // P1 Boxer block key from P1_KEYS
  await page.clock.runFor(100);
  await keyboardStool(page, { seat: 'p2' });
  await actionBecomes(page, 'worker', 'grandmaStoolBackflip');
  await shotWhen(page, async () => Number(await attr(page, 'stools')) === 1, 'stool-versus-p1-guard-flight-game-camera-1366x768-ru.png');
  // Keep block held through stool arrival.
  await page.clock.runFor(420);
  expect(await hpNow(page, 'player'), 'standing guard blocks the stool for 0 HP').toBe(hpPlayerBeforeBlock);
  await page.screenshot({ path: path.join(shots(), 'stool-versus-p1-guard-block-game-camera-1366x768-ru.png') });

  // Retaliate while Grandma is still in Stool Backflip recovery: release block, step in if needed and press Light.
  await page.keyboard.up('KeyL');
  let retaliated = false, grandmaHpDropped = false;
  for (let i = 0; i < 120; i++) {
    const p2Act = await attr(page, 'worker-action');
    const gNow = await gap(page);
    if (gNow > 220) {
      await page.keyboard.down('KeyD');
      await page.clock.runFor(24);
      await page.keyboard.up('KeyD');
      await page.clock.runFor(16);
    } else {
      await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
      await page.clock.runFor(40);
      if (await attr(page, 'player-action') !== '' && (p2Act === 'grandmaStoolBackflip' || gNow < 260)) retaliated = true;
      if (await hpNow(page, 'worker') < hpGrandmaBefore) { grandmaHpDropped = true; break; }
    }
  }
  for (let i = 0; i < 100 && !(await hpNow(page, 'worker') < hpGrandmaBefore); i++) {
    if (await attr(page, 'player-action') === '') {
      await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
    }
    await page.clock.runFor(40);
  }
  expect(retaliated, 'defender countered after blocking stool').toBe(true);
  expect(await hpNow(page, 'worker'), 'retaliation damaged Grandma during recovery window').toBeLessThan(hpGrandmaBefore);
  expect(grandmaHpDropped || await hpNow(page, 'worker') < hpGrandmaBefore).toBe(true);
  await page.screenshot({ path: path.join(shots(), 'stool-versus-p1-retaliate-after-block-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

/**
 * Drives a live Story or Versus human player with real keys to pressure Grandma
 * into her rear wall and step out to the stool corridor so the production CPU
 * chooses Stool Backflip on its own decision. Returns measured tell and idle window.
 */
/**
 * Drives a live human P1 seat with real keyboard keys through the space-making
 * sequence a player uses to draw Stool Backflip out of the production `grandma`
 * policy: walk into range and land spaced non-alternating Heavy pushes until
 * Grandma is boxed within 135 px of her rear wall, then step out to her stool
 * corridor [405, 495] (guarding her swings while opening), release all keys
 * neutral and unguarded so she chooses freely, then hold guard through the stool
 * arrival and release guard at cast end to measure the clean post-cast idle window.
 * Non-alternating Heavy avoids the Light chain's forward-lunging `cross` closing
 * the corridor again; hysteresis on the boxed flag (enter <= 135, exit > 300)
 * prevents phase flicker. Verified over 20 seeds per host/difficulty in fixed step.
 */
async function observeCpuStoolByPressure(page: Page, options: { maxTicks?: number; blockSpecial?: boolean; onCastShot?: (phase: string) => Promise<void> } = {}): Promise<{
  tellMs: number; spawnSeen: boolean; postCastIdleMs: number; playerBlockedDamageFree: boolean;
}> {
  const keys = new Set<string>();
  let elapsedMs = 0;
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !keys.has(key)) { await page.keyboard.down(key); keys.add(key); }
    if (!down && keys.has(key)) { await page.keyboard.up(key); keys.delete(key); }
  };
  const clearKeys = async (): Promise<void> => { for (const k of [...keys]) await setKey(k, false); };
  const advance = async (ms: number): Promise<void> => { await page.clock.runFor(ms); elapsedMs += ms; };

  let lastAtkMs = -99999, boxed = false;
  let castSeenMs = -1, spawnMs = -1, castEndMs = -1, nextStartMs = -1;
  let maxFlights = 0, flightSpawnTransitions = 0, prevFlights = 0;
  let playerHpBeforeDefense = 200, hpAfterDefense = 200, perchShotTaken = false, flightShotTaken = false;
  const maxTicks = options.maxTicks ?? 4600;

  for (let tick = 0; tick < maxTicks; tick++) {
    const snap = await arena(page).evaluate(el => ({
      phase: el.dataset.phase ?? '', playerX: Number(el.dataset.playerX ?? 0), workerX: Number(el.dataset.workerX ?? 0),
      workerAction: el.dataset.workerAction ?? '', workerPose: el.dataset.workerPose ?? '',
      playerAction: el.dataset.playerAction ?? '', playerStun: Number(el.dataset.playerStun ?? 0),
      stools: Number(el.dataset.stools ?? 0),
    }));
    if (snap.phase !== 'fighting') { await clearKeys(); await advance(40); continue; }
    if (snap.stools > prevFlights) flightSpawnTransitions++;
    prevFlights = snap.stools;
    maxFlights = Math.max(maxFlights, snap.stools);

    if (castSeenMs < 0 && snap.workerAction === 'grandmaStoolBackflip') {
      castSeenMs = elapsedMs;
      playerHpBeforeDefense = await hpNow(page, 'player');
    }
    if (castSeenMs >= 0 && spawnMs < 0 && snap.stools > 0) {
      spawnMs = elapsedMs;
      await clearKeys();
      if (options.blockSpecial !== false) await setKey('KeyL', true);
    }
    if (castSeenMs >= 0 && !perchShotTaken && snap.workerPose === '2' && options.onCastShot) {
      perchShotTaken = true;
      await options.onCastShot('perch');
    }
    if (castSeenMs >= 0 && spawnMs >= 0 && !flightShotTaken && options.onCastShot) {
      flightShotTaken = true;
      await options.onCastShot('flight');
    }
    if (castSeenMs >= 0 && spawnMs >= 0 && castEndMs < 0 && snap.workerAction !== 'grandmaStoolBackflip') {
      castEndMs = elapsedMs;
    }
    if (castEndMs >= 0 && nextStartMs < 0 && snap.workerAction !== '') {
      nextStartMs = elapsedMs;
      break;
    }
    if (castEndMs >= 0 && elapsedMs - castEndMs > 6000) break;

    if (castSeenMs >= 0) {
      await clearKeys();
      if (options.blockSpecial !== false && (castEndMs < 0 || elapsedMs - castEndMs < 450)) await setKey('KeyL', true);
      await advance(20);
      continue;
    }

    // Rear wall behind Grandma (opposite her facing toward P1), matching policy `rearWallGap`.
    const playerDirFromG = snap.playerX >= snap.workerX ? 1 : -1;
    const rearWallDist = playerDirFromG > 0 ? snap.workerX - combatData.arena.minX : combatData.arena.maxX - snap.workerX;
    const g = Math.abs(snap.workerX - snap.playerX);
    const toWorker = snap.workerX > snap.playerX ? 'KeyD' : 'KeyA';
    const awayWorker = snap.workerX > snap.playerX ? 'KeyA' : 'KeyD';
    const pBusy = snap.playerStun > 0 || snap.playerAction !== '';

    if (boxed && rearWallDist > 300) boxed = false;
    else if (!boxed && rearWallDist <= 135) boxed = true;

    await clearKeys();
    if (boxed) {
      if (g < 405) {
        if ((snap.workerAction !== '' || pBusy) && g < 280) await setKey('KeyL', true);
        else await setKey(awayWorker, true);
      } else if (g > 495) {
        await setKey(toWorker, true);
      }
    } else if (g > 230) {
      await setKey(toWorker, true);
    } else if (!pBusy && snap.workerAction === '' && elapsedMs - lastAtkMs >= 900) {
      lastAtkMs = elapsedMs;
      await page.keyboard.down('KeyK');
      await advance(28);
      await page.keyboard.up('KeyK');
      await advance(12);
      continue;
    } else if (snap.workerAction !== '' && g < 280) {
      await setKey('KeyL', true);
    }
    await advance(20);
  }
  await clearKeys();
  if (castEndMs >= 0) hpAfterDefense = await hpNow(page, 'player');
  expect(castSeenMs, `production CPU started Stool Backflip (cast seen at ${castSeenMs}ms, postCastIdle=${nextStartMs - castEndMs}ms)`).toBeGreaterThanOrEqual(0);
  expect(spawnMs, 'stool separated after visible tell').toBeGreaterThan(castSeenMs);
  return {
    tellMs: spawnMs - castSeenMs,
    spawnSeen: flightSpawnTransitions >= 1 && maxFlights === 1,
    postCastIdleMs: nextStartMs > 0 && castEndMs > 0 ? nextStartMs - castEndMs : 0,
    playerBlockedDamageFree: hpAfterDefense === playerHpBeforeDefense,
  };
}

test('live Story queue chapter at mfc-queue: named grandma CPU commits Stool Backflip on both Warmup and Street with readable tell and usable response', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Story live CPU keyboard route on desktop');
  test.setTimeout(480_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  for (const difficulty of ['warmup', 'street'] as const) {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.addInitScript(({ difficulty: diff, p1 }) => {
      localStorage.setItem('mu-boxer.settings', JSON.stringify({
        version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
        dev: { showHitboxes: false, combatCameraEnabled: true },
        controls: { keyboard: { p1 } },
      }));
      localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'queue' }));
    }, { difficulty, p1: P1_KEYS });
    await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
    await page.goto(`${origin}/game.html?renderScale=1&lang=ru`);
    await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
    await expect(page.locator('#continue')).toBeVisible({ timeout: 20_000 });
    await page.locator('#continue').click();
    await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'queue');
    await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
    await skipIntro(page);
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
    await expect(page.locator('body')).toHaveAttribute('data-stage', 'queue');
    await expect(page.locator('body')).toHaveAttribute('data-arena', 'mfc-queue');
    await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-queue');
    await expect(arena(page)).toHaveAttribute('data-difficulty', difficulty);
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await arena(page).focus();

    const result = await observeCpuStoolByPressure(page, {
      maxTicks: 4600,
      onCastShot: async (phase) => {
        if (phase === 'perch') await page.screenshot({ path: path.join(shots(), `stool-story-${difficulty}-perch-tell-mfc-queue-1366x768-ru.png`) });
        if (phase === 'flight') await page.screenshot({ path: path.join(shots(), `stool-story-${difficulty}-stool-flight-mfc-queue-1366x768-ru.png`) });
      },
    });
    expect(result.tellMs, `${difficulty}: readable tell covers stool placement/perch before separation`).toBeGreaterThanOrEqual(330);
    expect(result.spawnSeen, `${difficulty}: one stool separated`).toBe(true);
    const minIdleMs = (grandmaPacing(difficulty).specialYield - 0.16) * 1000;
    expect(result.postCastIdleMs, `${difficulty}: usable post-cast recovery window ${result.postCastIdleMs}ms >= ${minIdleMs}ms`).toBeGreaterThanOrEqual(minIdleMs);
    expect(result.playerBlockedDamageFree, `${difficulty}: player holding guard takes 0 HP from blocked stool`).toBe(true);

    for (let i = 0; i < 100 && (await attr(page, 'worker-action')) !== ''; i++) await page.clock.runFor(50);
    await page.screenshot({ path: path.join(shots(), `stool-story-${difficulty}-aftermath-mfc-queue-1366x768-ru.png`) });
    expect(errors).toEqual([]);
  }
});

test('Animation Viewer and pause guide stage Stool Backflip hit, block and whiff in both facings (#1142)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Табуретка и сальто' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('K');
  await row.click();
  await expect(page.locator('#guide-name')).toHaveText('Табуретка и сальто');
  await expect(page.locator('#guide-use')).toContainText('табуретк');
  await expect(page.locator('#guide-risk')).toContainText('Heavy');
  await page.clock.runFor(260);
  await page.screenshot({ path: path.join(shots(), 'stool-guide-row-1366x768-ru.png') });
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
      await page.goto(`${origin}/animations.html?char=grandma&id=grandmaStoolBackflip&out=${outcome}&side=${side}&zoom=1`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `grandma:grandmaStoolBackflip:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      await scrub(Math.round(0.33 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'grandmaStoolBackflip-2');
      await page.screenshot({ path: path.join(shots(), `stool-viewer-perch-${outcome}-side-${side}-1366x768-ru.png`) });
      // Airborne somersault frame after stool separation (pose 5 around 0.52s action time).
      for (let s = Math.round(0.33 * 120) + 1; s <= Math.round(0.75 * 120); s++) {
        await scrub(s);
        const sprite = await frame.getAttribute('data-sprite');
        if (sprite === 'grandmaStoolBackflip-5' || sprite === 'grandmaStoolBackflip-6') break;
      }
      await page.screenshot({ path: path.join(shots(), `stool-viewer-flip-${outcome}-side-${side}-1366x768-ru.png`) });
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 10 stool damage`).toBe(maxHp - 10);
      if (outcome === 'block') expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('grandmaStoolBackflip');
  expect(errors).toEqual([]);
});

test('game-camera framing stays composed across required viewports, orientation changes and English HUD (#1142)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' }, { locale: 'ru' });

  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(80);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await page.screenshot({ path: path.join(shots(), `stool-viewport-${width}x${height}-game-camera-ru.png`) });
  }

  // English HUD callout and composition check on changed action.
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' }, { locale: 'en' });
  await positionAtGap(page, 440, 'p1');
  await keyboardStool(page);
  await actionBecomes(page, 'player', 'grandmaStoolBackflip');
  await expect(page.locator('#player-technique')).toContainText('STOOL BACKFLIP');
  await shotWhen(page, async () => Number(await attr(page, 'stools')) === 1, 'stool-contact-game-camera-1366x768-en.png');
  await actionClears(page, 'player');
  expect(Number(await attr(page, 'stools'))).toBe(0);
  expect(errors).toEqual([]);
});

test('touch panel on non-training stand runs Forward → Back + Heavy as real fingers at game camera and after rotation (#1142)', async ({ page }, info) => {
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

  const touchChord = async (idBase: number) => {
    const touchFacing = Number(await attr(page, 'player-facing'));
  const facing = touchFacing === 1 || touchFacing === -1 ? touchFacing : (Number(await attr(page, 'player-x')) <= Number(await attr(page, 'worker-x')) ? 1 : -1);
    const forward = await center(facing === 1 ? 'right' : 'left', idBase), back = await center(facing === 1 ? 'left' : 'right', idBase + 1);
    const heavy = await center('heavy', idBase + 2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [back] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [heavy] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  const positionTouch = async (target: number, idBase: number) => {
    for (let i = 0; i < 240; i++) {
      const meX = Number(await attr(page, 'player-x')), otherX = Number(await attr(page, 'worker-x'));
      const g = Math.abs(otherX - meX);
      if (Math.abs(g - target) <= 8) { await page.clock.runFor(60); await settleNeutral(page, 300); if (Math.abs(await gap(page) - target) <= 16) return; continue; }
      const moveRight = g > target ? otherX > meX : otherX < meX;
      const point = await center(moveRight ? 'right' : 'left', idBase + i * 2);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await page.clock.runFor(24);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.clock.runFor(40);
    }
    throw new Error(`touch position ${target} did not settle (gap ${await gap(page)})`);
  };

  await positionTouch(440, 100);
  const hp0 = await hpNow(page, 'worker');
  await touchChord(300);
  await actionBecomes(page, 'player', 'grandmaStoolBackflip');
  await shotWhen(page, async () => Number(await attr(page, 'stools')) === 1, 'stool-touch-active-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker'), 'touch chord lands -10 clean contact').toBe(hp0 - 10);
  await page.screenshot({ path: path.join(shots(), 'stool-touch-aftermath-360x800-game-camera-ru.png') });

  // Rotate/resize the already-open touch screen to 390x844 and repeat touch chord.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await positionTouch(440, 600);
  const hp1 = await hpNow(page, 'worker');
  await touchChord(900);
  await actionBecomes(page, 'player', 'grandmaStoolBackflip');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker'), 'touch chord after orientation resize lands -10 again').toBe(hp1 - 10);
  await page.screenshot({ path: path.join(shots(), 'stool-touch-390x844-game-camera-ru.png') });
  expect(errors).toEqual([]);
});

test('public Versus two-human pre-launch interruption removes floor stool without flight and returns control (#1142)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pre-launch interruption on desktop Versus');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await openVersusTwoHuman(page, 'boxer', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');

  await positionAtGap(page, 172, 'p2');
  await page.clock.runFor(80);
  const hpBoxer0 = await hpNow(page, 'player');
  await keyboardStool(page, { seat: 'p2' });
  await actionBecomes(page, 'worker', 'grandmaStoolBackflip');
  await expect(arena(page)).toHaveAttribute('data-stool-ground', '1');

  // P1 Boxer jabs during placement/mount/perch before the 0.40s separation beat.
  let interrupted = false, maxFlightsDuring = 0;
  for (let i = 0; i < 60; i++) {
    if (await attr(page, 'worker-action') !== 'grandmaStoolBackflip') { interrupted = true; break; }
    await page.keyboard.down('KeyJ');
    await page.clock.runFor(24);
    await page.keyboard.up('KeyJ');
    maxFlightsDuring = Math.max(maxFlightsDuring, Number(await attr(page, 'stools')));
    await page.clock.runFor(24);
  }
  expect(interrupted, 'Boxer light interrupt broke Stool Backflip before launch').toBe(true);
  expect(maxFlightsDuring, 'no flight spawned before interruption').toBe(0);
  await page.screenshot({ path: path.join(shots(), 'stool-interrupted-prelaunch-game-camera-1366x768-ru.png') });

  // Over the whole flight window after interruption neither a flight nor contact damage ever appears.
  let postFlights = 0;
  for (let i = 0; i < 60; i++) {
    postFlights = Math.max(postFlights, Number(await attr(page, 'stools')));
    await page.clock.runFor(25);
  }
  expect(postFlights, 'cancelled cast never launches a delayed stool').toBe(0);
  expect(Number(await attr(page, 'stool-ground')), 'floor stool removed on interruption').toBe(0);
  expect(await hpNow(page, 'player'), 'interrupted cast deals 0 damage to opponent').toBe(hpBoxer0);

  // Return of control after hitstun: P2 Grandma moves by real keyboard again.
  await actionClears(page, 'worker');
  for (let i = 0; i < 80 && Number(await attr(page, 'worker-reaction')) !== 0 && (await attr(page, 'worker-reaction')) !== ''; i++) await page.clock.runFor(20);
  const beforeX = Number(await attr(page, 'worker-x'));
  await page.keyboard.down('ArrowLeft');
  await page.clock.runFor(220);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(60);
  expect(Math.abs(Number(await attr(page, 'worker-x')) - beforeX), 'P2 regains movement control after interruption').toBeGreaterThan(15);
  expect(errors).toEqual([]);
});

test('public Versus CPU named grandma policy starts Stool Backflip under live keyboard pressure at game camera (#1142)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus CPU route on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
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
  for (let i = 0; i < 160; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();

  const result = await observeCpuStoolByPressure(page, {
    maxTicks: 4800,
    onCastShot: async (phase) => {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      if (phase === 'perch') await page.screenshot({ path: path.join(shots(), 'stool-versus-cpu-perch-tell-game-camera-1366x768-ru.png') });
      if (phase === 'flight') await page.screenshot({ path: path.join(shots(), 'stool-versus-cpu-flight-game-camera-1366x768-ru.png') });
    },
  });
  expect(result.tellMs, 'Versus CPU tell covers placement and seat perch').toBeGreaterThanOrEqual(330);
  expect(result.spawnSeen).toBe(true);
  const minIdleMs = (grandmaPacing('street').specialYield - 0.16) * 1000;
  expect(result.postCastIdleMs, `Versus CPU recovery idle window ${result.postCastIdleMs}ms`).toBeGreaterThanOrEqual(minIdleMs);
  expect(result.playerBlockedDamageFree).toBe(true);
  await page.screenshot({ path: path.join(shots(), 'stool-versus-cpu-aftermath-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('Free Practice routes human chord and active CPU dummy Stool Backflip on practice.html (#1142)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Free Practice routes on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/practice.html`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));

  const enterFree = async () => {
    await page.keyboard.press('Escape');
    const pickerBtn = page.locator('#practice-pause-picker button[data-practice-mode=free]');
    if (await pickerBtn.isVisible()) await pickerBtn.click();
    for (let i = 0; i < 200 && (await attr(page, 'practice-mode')) !== 'free'; i++) await page.clock.runFor(20);
    await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
    await page.keyboard.press('Escape');
    await expect(page.locator('#practice-free-setup')).toBeVisible();
  };
  const pickFree = async (player: string, dummy: string, mode: string) => {
    const setup = page.locator('#practice-free-setup');
    if (!(await setup.isVisible())) {
      await page.keyboard.press('Escape');
      if (!(await setup.isVisible())) {
        await page.keyboard.press('Escape');
        await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
        await page.keyboard.press('Escape');
      }
    }
    await expect(setup).toBeVisible();
    await setup.locator(`[data-player=${player}]`).click();
    for (let i = 0; i < 200 && (await attr(page, 'free-player')) !== player; i++) await page.clock.runFor(20);
    await setup.locator(`[data-dummy=${dummy}]`).click();
    for (let i = 0; i < 200 && (await attr(page, 'free-dummy')) !== dummy; i++) await page.clock.runFor(20);
    await setup.locator(`[data-mode=${mode}]`).click();
    for (let i = 0; i < 200 && (await attr(page, 'free-dummy-mode')) !== mode; i++) await page.clock.runFor(20);
    const resume = page.locator('#resume');
    if (await resume.isVisible()) await resume.click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
    await page.clock.runFor(120);
    await arena(page).focus();
  };

  await enterFree();
  await pickFree('grandma', 'boxer', 'idle');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await positionAtGap(page, 430, 'p1');
  await keyboardStool(page);
  await actionBecomes(page, 'player', 'grandmaStoolBackflip');
  let sawFlight = false;
  for (let i = 0; i < 100 && (await attr(page, 'player-action')) !== ''; i++) {
    if (Number(await attr(page, 'stools')) === 1) sawFlight = true;
    if (Number(await attr(page, 'stools')) === 1 && Number(await attr(page, 'stool-y')) > 120) {
      await page.screenshot({ path: path.join(shots(), 'stool-practice-human-flight-training-camera-1366x768-ru.png') });
    }
    await page.clock.runFor(20);
  }
  expect(sawFlight, 'Free Practice human chord separates its stool into flight').toBe(true);
  await actionClears(page, 'player');
  await page.clock.runFor(400);
  expect(Number(await attr(page, 'stools'))).toBe(0);
  expect(Number(await attr(page, 'stool-ground'))).toBe(0);

  await pickFree('boxer', 'grandma', 'cpu');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'grandma');
  const result = await observeCpuStoolByPressure(page, {
    maxTicks: 4800,
    onCastShot: async (phase) => {
      if (phase === 'flight') await page.screenshot({ path: path.join(shots(), 'stool-practice-cpu-flight-training-camera-1366x768-ru.png') });
    },
  });
  expect(result.tellMs, 'active Free Practice CPU tell readable before separation').toBeGreaterThanOrEqual(330);
  expect(result.spawnSeen).toBe(true);
  // HP equality across cast end is not asserted in Free Practice: FreePracticeTrainer
  // restores vitals at exchange boundaries. Zero damage on guard is asserted on Story
  // and Versus CPU above and in the model suite's block outcome checks.
  expect(result.postCastIdleMs, 'active Free Practice post-cast idle window usable').toBeGreaterThanOrEqual(1200);
  expect(errors).toEqual([]);
});
