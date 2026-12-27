import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Running Headbutt («С разбега», #1125) on real browser hosts at the game camera
 * (`data-camera="on"` on non-training DEV stand, public two-human Versus and the
 * Story finale): real keyboard, emulated-pad and CDP touch Forward → Forward + Heavy
 * starts in both facings; one -16 mid forehead contact at the end of the bounded
 * run budget; early run and recovery deal 0 damage; standing guard blocks for 0 HP
 * and answers with a punish; far whiff and refused inputs; wall-safe bounds;
 * the Animation Viewer's hit/block/whiff scenes in both facings; responsive
 * viewports and orientation changes; and the named CPU in the Story office with
 * its preserved epilogue route.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1125');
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

/** Walks seat `who` toward the other fighter until gap <= stop. */
async function walkTo(page: Page, who: 'p1' | 'p2', stop: number, key?: string): Promise<void> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const toward = key ?? (Number(await attr(page, `${otherSlot}-x`)) >= Number(await attr(page, `${meSlot}-x`))
    ? (who === 'p1' ? 'KeyD' : 'ArrowRight') : (who === 'p1' ? 'KeyA' : 'ArrowLeft'));
  await page.keyboard.down(toward);
  for (let i = 0; i < 700 && await gap(page) > stop; i++) await page.clock.runFor(40);
  await page.keyboard.up(toward);
  await page.clock.runFor(200);
}

/** Positions a human seat at an exact gap from a stationary partner by walking both toward and away as needed. */
async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 8): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 200; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(60);
      const settled = await gap(page);
      if (Math.abs(settled - target) <= tolerance + 6) {
        await page.clock.runFor(320); // neutral window beyond specialWindow clears chord tap history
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
  await page.clock.runFor(320);
  const g = await gap(page);
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 16);
  return g;
}

/** Approach chasing CPU to the calibrated start band, then atomically switch to uninterrupted retreat until it commits Running Headbutt. */
async function induceCpuHeadlongByRetreat(page: Page): Promise<void> {
  const initialToward = Number(await attr(page, 'worker-x')) > Number(await attr(page, 'player-x')) ? 'KeyD' : 'KeyA';
  await page.keyboard.down(initialToward);
  for (let i = 0; i < 600 && await gap(page) > 490; i++) await page.clock.runFor(12);
  await page.keyboard.up(initialToward);
  const awayKey = Number(await attr(page, 'worker-x')) > Number(await attr(page, 'player-x')) ? 'KeyA' : 'KeyD';
  await page.keyboard.down(awayKey);
  let found = false;
  for (let tick = 0; tick < 300 && !found; tick++) {
    await page.clock.runFor(16);
    found = (await attr(page, 'worker-action')) === 'banditHeadlong';
  }
  await page.keyboard.up(awayKey);
  await page.clock.runFor(0);
  expect(found, 'named CPU Bandit commits Running Headbutt on observed player retreat').toBe(true);
}

/** Real keyboard Forward → Forward + Heavy on the chosen human seat, relative to its current facing. */
async function keyboardHeadlong(page: Page, options: { seat?: 'p1' | 'p2'; forwardHeld?: boolean } = {}): Promise<void> {
  const seat = options.seat ?? 'p1';
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await arena(page).getAttribute(`data-${meSeat}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing)
    : (Number(await attr(page, `${otherSeat}-x`)) >= Number(await attr(page, `${meSeat}-x`)) ? 1 : -1);
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const heavyKey = seat === 'p1' ? 'KeyK' : 'Digit2';
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(40);
  await page.keyboard.up(fwdKey);
  await page.clock.runFor(40);
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(40);
  if (!options.forwardHeld) await page.keyboard.up(fwdKey);
  await page.clock.runFor(30);
  await page.keyboard.down(heavyKey);
  await page.clock.runFor(30);
  await page.keyboard.up(heavyKey);
  if (options.forwardHeld) await page.keyboard.up(fwdKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 90; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 220 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string, pose?: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const celAttr = await arena(page).getAttribute(`data-${seat}-cel`);
    const phaseOk = celAttr === null ? await attr(page, `${seat}-action`) === 'banditHeadlong' : celAttr === phase;
    if (phaseOk && (pose === undefined || await attr(page, `${seat}-pose`) === pose)) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`the ${phase} cel (pose ${pose ?? 'any'}) never showed for the shot ${name}`);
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

test('non-training stand at game camera: keyboard headlong lands one -16 forehead hit at run budget end, early run deals 0, ordinary Heavy and denials keep their routes (#1125)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and game-camera evidence on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');

  // Stand inside the connecting start band (~392 before the short chord taps).
  await positionAtGap(page, 480, 'p1');
  const startGapBeforeChord = await gap(page);
  expect(startGapBeforeChord).toBeGreaterThanOrEqual(460);
  expect(startGapBeforeChord).toBeLessThanOrEqual(500);

  const hp0 = await hpNow(page, 'worker');
  await keyboardHeadlong(page);
  await actionBecomes(page, 'player', 'banditHeadlong');
  await expect(page.locator('#player-technique')).toContainText('С РАЗБЕГА');
  const rootAtStart = Number(await attr(page, 'player-x'));

  await celShot(page, 'player', 'windup', 'headlong-load-p1-game-camera-1366x768-ru.png', '1');
  await celShot(page, 'player', 'windup', 'headlong-early-run-p1-game-camera-1366x768-ru.png', '2');
  expect(await hpNow(page, 'worker'), 'early run stride has no hit zone and deals 0 damage').toBe(hp0);

  await celShot(page, 'player', 'active', 'headlong-contact-p1-game-camera-1366x768-ru.png', '4');
  const rootAtContact = Number(await attr(page, 'player-x'));
  await expect(arena(page)).toHaveAttribute('data-player-contacts', '0');
  const runTravel = rootAtContact - rootAtStart;
  expect(runTravel, `root covered its calibrated 293 px run budget (${runTravel.toFixed(1)})`).toBeGreaterThan(280);
  expect(runTravel).toBeLessThan(306);

  await celShot(page, 'player', 'recovery', 'headlong-recovery-p1-game-camera-1366x768-ru.png', '1');
  await actionClears(page, 'player');
  await page.clock.runFor(250);

  expect(await hpNow(page, 'worker'), 'one clean forehead contact takes exactly 16 HP').toBe(hp0 - 16);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(Number(await attr(page, 'worker-y')), 'clean hit pushes without launch').toBe(0);
  await page.screenshot({ path: path.join(shots(), 'headlong-aftermath-p1-game-camera-1366x768-ru.png') });

  // Forward-held variant also lands from the band (extra walk during held taps compensated in pre-chord gap).
  const preHoldGap = await positionAtGap(page, 520, 'p1');
  expect(preHoldGap).toBeGreaterThanOrEqual(505);
  const hpHold0 = await hpNow(page, 'worker');
  await keyboardHeadlong(page, { forwardHeld: true });
  await actionBecomes(page, 'player', 'banditHeadlong');
  await actionClears(page, 'player');
  await page.clock.runFor(250);
  expect(await hpNow(page, 'worker'), 'forward held at press lands the same clean contact').toBe(hpHold0 - 16);

  // Ordinary Heavy independence after headlong: plain neutral Heavy starts banditHeavyDrop.
  await positionAtGap(page, 180, 'p1');
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'banditHeavyDrop');
  expect(await attr(page, 'player-action')).toBe('banditHeavyDrop');
  await actionClears(page, 'player');

  // Down + Heavy keeps banditLowRising priority even with a prior forward tap.
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(30);
  await page.keyboard.down('KeyS'); await page.clock.runFor(40);
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'banditLowRising');
  expect(await attr(page, 'player-action')).toBe('banditLowRising');
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');

  // Refused chords on real keyboard: held block refuses headlong; single forward tap + held-forward Heavy refuses cleanly.
  await page.keyboard.down('KeyL'); await page.clock.runFor(60);
  await keyboardHeadlong(page);
  await page.clock.runFor(250);
  expect(await attr(page, 'player-action')).not.toBe('banditHeadlong');
  await page.keyboard.up('KeyL');
  await page.clock.runFor(150);

  await page.keyboard.down('KeyD');
  await page.clock.runFor(120); // one continuous hold is one tap, not two
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'a single held forward direction never fires double-forward headlong').not.toBe('banditHeadlong');
  await page.keyboard.up('KeyD');
  await page.clock.runFor(150);

  // Far whiff beyond the run budget + forehead zone: completes terminal cel with no contact and shows braking recovery.
  const farGap = await positionAtGap(page, 590, 'p1');
  expect(farGap).toBeGreaterThanOrEqual(570);
  const hpW0 = await hpNow(page, 'worker');
  await keyboardHeadlong(page);
  await actionBecomes(page, 'player', 'banditHeadlong');
  await celShot(page, 'player', 'active', 'headlong-whiff-active-game-camera-1366x768-ru.png', '4');
  await celShot(page, 'player', 'recovery', 'headlong-whiff-recovery-game-camera-1366x768-ru.png', '1');
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  expect(await hpNow(page, 'worker'), 'far headlong beyond travel budget whiffs with zero damage').toBe(hpW0);
  expect(errors).toEqual([]);
});

test('non-training stand at game camera: emulated pad Forward → Forward + Heavy lands the same -16 headbutt (#1125)', async ({ page }, info) => {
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

  // Pad D-pad Right (15) walks to band; Right (15) → Right (15) + Heavy (2) starts headlong.
  await padButton(15, true);
  for (let i = 0; i < 600 && await gap(page) > 480; i++) await page.clock.runFor(40);
  await padButton(15, false);
  await page.clock.runFor(250);
  const hp0 = await hpNow(page, 'worker');

  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(40);
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(30);
  await padButton(2, true); await page.clock.runFor(30); await padButton(2, false);
  await actionBecomes(page, 'player', 'banditHeadlong');
  await celShot(page, 'player', 'active', 'headlong-pad-contact-game-camera-1366x768-ru.png', '4');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 16);
  expect(errors).toEqual([]);
});

test('non-training stand at game camera: named CPU Bandit starts Running Headbutt on observed retreat and keyboard kick interrupts run (#1125)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'CPU retreat and interrupt witness on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'boxer', p2: 'bandit' });
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();

  await induceCpuHeadlongByRetreat(page);
  expect(await attr(page, 'worker-cel')).toBe('windup');
  await page.screenshot({ path: path.join(shots(), 'headlong-cpu-windup-before-interrupt-game-camera-1366x768-ru.png') });

  // Interrupt the committed run with a real keyboard lead kick as Bandit closes into reach.
  const hpBandit0 = await hpNow(page, 'worker');
  const hpPlayer0 = await hpNow(page, 'player');
  let kicked = false, reachedActive = false;
  for (let i = 0; i < 140; i++) {
    const wa = await attr(page, 'worker-action'), wc = await attr(page, 'worker-cel');
    if (wa === 'banditHeadlong' && wc === 'active') reachedActive = true;
    if (kicked && (await hpNow(page, 'worker')) < hpBandit0) break;
    const g = await gap(page);
    if (!kicked && wa === 'banditHeadlong' && wc === 'windup' && g <= 350) {
      await page.keyboard.down('KeyN'); await page.clock.runFor(32); await page.keyboard.up('KeyN');
      kicked = true;
      continue;
    }
    await page.clock.runFor(12);
  }
  expect(kicked, 'run closed into kick range so a real lead kick could be thrown').toBe(true);
  expect(reachedActive, 'interrupted running headbutt never reaches its terminal active forehead cel').toBe(false);
  expect(await hpNow(page, 'worker'), 'interrupt kick damages Bandit').toBeLessThan(hpBandit0);
  expect(await hpNow(page, 'player'), 'interrupted headbutt deals no clean contact to player').toBe(hpPlayer0);
  await page.screenshot({ path: path.join(shots(), 'headlong-cpu-interrupted-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Versus two-human seats: clean hit, P2 guard and punish after block, and P2 human chord facing left at game camera (#1125)', async ({ page }, info) => {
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
  await positionAtGap(page, 480, 'p1');

  // Clean forehead contact on human P2 Boxer.
  const hpW0 = await hpNow(page, 'worker'), wxClean0 = Number(await attr(page, 'worker-x'));
  await keyboardHeadlong(page, { seat: 'p1' });
  await actionBecomes(page, 'player', 'banditHeadlong');
  await celShot(page, 'player', 'active', 'headlong-versus-p1-clean-contact-game-camera-1366x768-ru.png', '4');
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  expect(await hpNow(page, 'worker')).toBe(hpW0 - 16);
  const cleanPush = Number(await attr(page, 'worker-x')) - wxClean0;
  expect(cleanPush).toBeGreaterThan(25);
  expect(Number(await attr(page, 'worker-x')), 'no side swap').toBeGreaterThan(Number(await attr(page, 'player-x')));

  // P2 holds standing block on real keyboard (Digit5): mid forehead is blocked with smaller push, then P2 punishes with lead kick.
  await positionAtGap(page, 480, 'p1');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(80);
  const hpBlock0 = await hpNow(page, 'worker'), wxBlock0 = Number(await attr(page, 'worker-x'));
  await keyboardHeadlong(page, { seat: 'p1' });
  await actionBecomes(page, 'player', 'banditHeadlong');
  await celShot(page, 'player', 'active', 'headlong-versus-p1-guard-contact-game-camera-1366x768-ru.png', '4');
  await actionClears(page, 'player');
  await page.clock.runFor(150);
  await page.keyboard.up('Digit5');
  expect(await hpNow(page, 'worker'), 'standing guard holds the running headbutt for 0 HP damage').toBe(hpBlock0);
  const guardPush = Number(await attr(page, 'worker-x')) - wxBlock0;
  expect(guardPush, `guard push (${guardPush.toFixed(1)}) smaller than clean push (${cleanPush.toFixed(1)})`).toBeLessThan(cleanPush - 8);

  // Retaliate after guard: walk P2 into kick range and press lead kick (Digit3) while Bandit is open.
  await positionAtGap(page, 175, 'p2');
  const hpBanditAfterBlock = await hpNow(page, 'player');
  await page.keyboard.down('Digit3'); await page.clock.runFor(30); await page.keyboard.up('Digit3');
  await actionClears(page, 'worker');
  await page.clock.runFor(250);
  expect(await hpNow(page, 'player'), 'guard then retaliate lands a real punish on Bandit').toBeLessThan(hpBanditAfterBlock);

  // Second match: human P2 Bandit facing left (-1) on keyboard vs human P1 Boxer.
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

  await positionAtGap(page, 480, 'p2');
  expect(Number(await attr(page, 'worker-x'))).toBeGreaterThan(Number(await attr(page, 'player-x')) + 300); // Bandit on right facing left (-1)
  const hpP0 = await hpNow(page, 'player');
  await keyboardHeadlong(page, { seat: 'p2' });
  await actionBecomes(page, 'worker', 'banditHeadlong');
  await celShot(page, 'worker', 'active', 'headlong-versus-p2-clean-contact-game-camera-1366x768-ru.png', '4');
  await actionClears(page, 'worker');
  await page.clock.runFor(250);
  expect(await hpNow(page, 'player'), 'human P2 Bandit headlong facing left deals 16 to P1').toBe(hpP0 - 16);
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Running Headbutt and stage hit, block, whiff in both facings (#1125)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'С разбега' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('K');
  await page.keyboard.press('Escape');
  await page.clock.resume();

  const contactStep = Math.round(0.42 * 120);
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');

  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=bandit&id=banditHeadlong&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `bandit:banditHeadlong:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      await scrub(contactStep);
      await expect(frame).toHaveAttribute('data-sprite', 'banditHeadlong-4');
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 16 damage`).toBe(maxHp - 16);
      if (outcome === 'block') {
        expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
        expect(Number(await frame.getAttribute('data-target-guard'))).toBeLessThan(100);
      }
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
      if (outcome !== 'block') {
        await scrub(contactStep);
        await page.screenshot({ path: path.join(shots(), `headlong-viewer-${outcome}-side-${side}-1366x768-ru.png`) });
      }
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('banditHeadlong');
  expect(errors).toEqual([]);
});

test('Running Headbutt stays framed at game camera across required viewports and orientation changes (#1125)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' }, { locale: 'ru' });

  // Already-open portrait screen rotates to landscape first, then cycles all required sizes.
  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await positionAtGap(page, 480, 'p1');
    await keyboardHeadlong(page);
    await actionBecomes(page, 'player', 'banditHeadlong');
    await celShot(page, 'player', 'active', `headlong-contact-${width}x${height}-game-camera-ru.png`, '4');
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena canvas box exists`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await actionClears(page, 'player');
  }
  expect(errors).toEqual([]);
});

test('English HUD names Running Headbutt on its active game-camera contact (#1125)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on desktop');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' }, { locale: 'en' });
  await positionAtGap(page, 480, 'p1');
  await keyboardHeadlong(page);
  await actionBecomes(page, 'player', 'banditHeadlong');
  await expect(page.locator('#player-technique')).toContainText('RUNNING HEADBUTT');
  await celShot(page, 'player', 'active', 'headlong-contact-game-camera-1366x768-en.png', '4');
  expect(errors).toEqual([]);
});

test('real Story finale host runs named CPU Running Headbutt at mfc-manager-office and preserves win → epilogue (#1125)', async ({ page }, info) => {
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

  await induceCpuHeadlongByRetreat(page);
  await celShot(page, 'worker', 'active', 'headlong-story-cpu-active-mfc-manager-office-game-camera-1366x768-ru.png', '4');
  await page.keyboard.down('KeyL');
  for (let i = 0; i < 80 && (await attr(page, 'worker-action')) === 'banditHeadlong'; i++) await page.clock.runFor(30);
  await page.keyboard.up('KeyL');
  await page.clock.runFor(200);

  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'headlong-story-win-1366x768-ru.png') });
  await page.locator('#fight-continue').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'epilogue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  await page.screenshot({ path: path.join(shots(), 'headlong-story-epilogue-1366x768-ru.png') });
  expect(duration('epilogue')).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('touch panel on non-training stand runs Forward → Forward + Heavy as real fingers at game camera (#1125)', async ({ page }, info) => {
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

  const touchChord = async (fwdId: number, heavyId: number) => {
    const forward = await center('right', fwdId), heavy = await center('heavy', heavyId);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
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

  const positionTouch = async (target: number, idBase: number) => {
    for (let i = 0; i < 200; i++) {
      const meX = Number(await attr(page, 'player-x')), otherX = Number(await attr(page, 'worker-x'));
      const g = Math.abs(otherX - meX);
      if (Math.abs(g - target) <= 8) { await page.clock.runFor(60); if (Math.abs(await gap(page) - target) <= 14) return; continue; }
      const moveRight = g > target ? otherX > meX : otherX < meX;
      const point = await center(moveRight ? 'right' : 'left', idBase + i);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await page.clock.runFor(24);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.clock.runFor(40);
    }
    throw new Error(`touch position ${target} did not settle (gap ${await gap(page)})`);
  };
  await positionTouch(480, 100);

  const hp0 = await hpNow(page, 'worker');
  await touchChord(2, 3);
  await actionBecomes(page, 'player', 'banditHeadlong');
  await celShot(page, 'player', 'active', 'headlong-touch-active-360x800-game-camera-ru.png', '4');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 16);
  await page.screenshot({ path: path.join(shots(), 'headlong-touch-360x800-game-camera-ru.png') });

  // Rotate/resize the already-open touch screen to 390x844 and repeat the touch chord.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await positionTouch(480, 500);
  const hp1 = await hpNow(page, 'worker');
  await touchChord(12, 13);
  await actionBecomes(page, 'player', 'banditHeadlong');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker')).toBe(hp1 - 16);
  await page.screenshot({ path: path.join(shots(), 'headlong-touch-390x844-game-camera-ru.png') });
  expect(errors).toEqual([]);
});

test('fighter silhouette and basic contact matchup check: Boxer vs standing unguarded Bandit with documented low/kick answers (#1125)', async ({ page }, info) => {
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

  await walkTo(page, 'p1', 160);
  expect(Number(await attr(page, 'worker-y'))).toBe(0);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  await expect(arena(page)).toHaveAttribute('data-worker-action', '');
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'false');
  await page.screenshot({ path: path.join(shots(), 'silhouette-matchup-standing-idle-1366x768-ru.png') });

  // Bandit's standing crown is 370.9 world px; since #1134 Boxer's close standing Light calibrates to the
  // approved boxer-8 body jab against short standing opponents and lands on Bandit's body for 9 damage.
  const hpIdle = await hpNow(page, 'worker');
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'jab');
  await page.clock.runFor(95);
  await page.screenshot({ path: path.join(shots(), 'silhouette-close-jab-contact-1366x768-ru.png') });
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  const hpAfterJab = await hpNow(page, 'worker');
  expect(hpAfterJab, 'calibrated close standing jab reaches standing Bandit for 9 damage').toBe(hpIdle - 9);

  await walkTo(page, 'p1', 160);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'leadKick');
  await page.clock.runFor(95);
  await page.screenshot({ path: path.join(shots(), 'silhouette-lead-kick-contact-1366x768-ru.png') });
  await actionClears(page, 'player');
  await page.clock.runFor(250);
  expect(await hpNow(page, 'worker'), 'standing lead kick reaches standing Bandit at close range').toBe(hpAfterJab - 15);

  await walkTo(page, 'p1', 160);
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

  await page.keyboard.down('KeyA');
  for (let i = 0; i < 300 && await gap(page) < 500; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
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
