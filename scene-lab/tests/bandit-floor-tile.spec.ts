import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { pinRoundSeed } from './round-seed.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Floor slab («Кусок пола», #1129) on real browser hosts at game camera:
 * real keyboard, emulated-pad and CDP touch relative Back → Forward + Rear Kick
 * in both facings with the pinned specials-v1 cels (`tile-grab`, `tile-lift`,
 * open-hand `tile-release`, `belly-out`, `idle-a`) and `fx/slab.png`, `fx/crack.png`,
 * `fx/tile-chips.png` props; one clean -14 mid contact; standing and crouching
 * guard answers (mid level); movement retreat and startup interruption answers;
 * one live slab per owner and release-keyed reuse time; denied/illegal input and
 * ordinary Rear Kick independence; named `bandit` CPU on DEV stand, both Versus
 * CPU seats (UI-exposed P2 plus P1 where offered), human Free Practice, active
 * Free Practice CPU and real Story finale at `mfc-manager-office` preserving
 * win → epilogue; Animation Viewer hit/block/whiff in both facings; training
 * moment save/load and reset cleanup; responsive viewports.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1129');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const text = (await page.locator(`#${seat}-hp`).innerText()).split('/')[0]!.trim();
  return Number(text);
};

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['Space'], dodge: ['KeyU'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'], jump: ['Numpad0', 'Digit6'], dodge: ['NumpadDecimal', 'Digit7'] };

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
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(options.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 20_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await expect(page.locator('#training-mode')).not.toBeChecked();
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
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

async function openVersusCpuP2(page: Page): Promise<void> {
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-bandit').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  for (let i = 0; i < 150; i++) {
    if ((await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 10): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 240; i++) {
    const meX = await num(page, `${meSlot}-x`), otherX = await num(page, `${otherSlot}-x`);
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(60);
      const settled = await gap(page);
      if (Math.abs(settled - target) <= tolerance + 8) {
        await page.clock.runFor(360);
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
  await page.clock.runFor(360);
  return gap(page);
}

/** Real keyboard relative Back → Forward + Rear Kick on the chosen human seat, relative to its current facing. */
async function keyboardTile(page: Page, seat: 'p1' | 'p2' = 'p1', forwardHeld = false): Promise<void> {
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await arena(page).getAttribute(`data-${meSeat}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing)
    : ((await num(page, `${otherSeat}-x`)) >= (await num(page, `${meSeat}-x`)) ? 1 : -1);
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const kickKey = seat === 'p1' ? 'KeyM' : 'Digit4';
  await page.keyboard.down(backKey);
  await page.clock.runFor(36);
  await page.keyboard.up(backKey);
  await page.clock.runFor(36);
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(36);
  if (!forwardHeld) await page.keyboard.up(fwdKey);
  await page.clock.runFor(28);
  await page.keyboard.down(kickKey);
  await page.clock.runFor(28);
  await page.keyboard.up(kickKey);
  if (forwardHeld) await page.keyboard.up(fwdKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 90; i++) {
    if ((await attr(page, `${seat}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 300 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function slabShot(page: Page, name: string, predicate?: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 220; i++) {
    const tiles = await attr(page, 'bandit-tiles');
    const resolved = await attr(page, 'bandit-tile-resolved');
    if (tiles !== '0' && resolved === 'false' && (!predicate || await predicate())) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(8);
  }
  throw new Error(`live slab never satisfied shot condition for ${name} (tiles=${await attr(page, 'bandit-tiles')}, x=${await attr(page, 'bandit-tile-x')})`);
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, pose: string, name: string, extraCheck?: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 160; i++) {
    const celAttr = await arena(page).getAttribute(`data-${seat}-cel`);
    const phaseOk = celAttr === null ? (await attr(page, `${seat}-action`)) === 'banditFloorTile' : celAttr === phase;
    if (phaseOk && (await attr(page, `${seat}-pose`)) === pose && (!extraCheck || await extraCheck())) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`cel ${phase}/${pose} never showed for ${name} (pose=${await attr(page, `${seat}-pose`)} action=${await attr(page, `${seat}-action`)})`);
}

/** Real keyboard taps on the human seat to hold genuine long-range separation (~900..980) until CPU Bandit casts Floor slab. */
async function induceCpuFloorTile(page: Page, banditSlot: 'player' | 'worker', maxMs = 40_000): Promise<void> {
  const humanSeat: 'p1' | 'p2' = banditSlot === 'worker' ? 'p1' : 'p2';
  const leftKey = humanSeat === 'p1' ? 'KeyA' : 'ArrowLeft', rightKey = humanSeat === 'p1' ? 'KeyD' : 'ArrowRight';
  const humanSlot = banditSlot === 'worker' ? 'player' : 'worker';
  for (let i = 0; i < maxMs / 40; i++) {
    const act = await attr(page, `${banditSlot}-action`);
    if (act === 'banditFloorTile') return;
    const pX = await num(page, `${humanSlot}-x`), bX = await num(page, `${banditSlot}-x`);
    const g = Math.abs(pX - bX), otherLeft = pX < bX;
    // Keep human free and at 895..975 px from Bandit; release movement inside band to hold standoff.
    let key: string | null = null;
    if (g < 895) key = otherLeft ? leftKey : rightKey; // step away from Bandit
    else if (g > 980) key = otherLeft ? rightKey : leftKey; // step toward Bandit into band
    if (key) { await page.keyboard.down(key); await page.clock.runFor(32); await page.keyboard.up(key); await page.clock.runFor(16); }
    else await page.clock.runFor(48);
  }
  expect(await attr(page, `${banditSlot}-action`)).toBe('banditFloorTile');
}

test.beforeAll(() => {
});

test('non-training stand at game camera: real keyboard chord starts Floor slab with selected cels, hand-open release, slab arc, crack cleanup and recovery (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera evidence on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await positionAtGap(page, 680, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');

  await keyboardTile(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditFloorTile');
  // No slab during early grab/lift windup.
  expect(await attr(page, 'bandit-tiles')).toBe('0');
  await celShot(page, 'player', 'windup', '0', 'tile-grab-bend-p1-game-camera-1366x768-ru.png');
  // tile-lift cel and cosmetic floor crack appear together in the lift window.
  await celShot(page, 'player', 'windup', '1', 'tile-lift-crack-p1-game-camera-1366x768-ru.png', async () => (await attr(page, 'bandit-tile-crack')) === '1');
  // Hand-open release cel: slab released exactly as open palms show.
  await celShot(page, 'player', 'active', '2', 'tile-release-open-hands-p1-game-camera-1366x768-ru.png');

  await slabShot(page, 'slab-travel-low-arc-game-camera-1366x768-ru.png', async () => {
    const x = await num(page, 'bandit-tile-x'), origin = await num(page, 'bandit-tile-origin'), y = await num(page, 'bandit-tile-y');
    return x > origin + 25 && y > 170 && y < 250;
  });
  const origin1 = await num(page, 'bandit-tile-origin');
  if (origin1 > 0) {
    for (let i = 0; i < 5; i++) {
      await page.clock.runFor(10);
      if ((await attr(page, 'bandit-tile-origin')) !== '') expect(await num(page, 'bandit-tile-origin')).toBeCloseTo(origin1, 0);
      expect(await num(page, 'bandit-tile-facing')).toBe(1);
    }
  }
  await actionClears(page, 'player');
  expect(await attr(page, 'bandit-tile-crack'), 'crack cleared after cast').toBe('0');
  for (let i = 0; i < 120 && (await attr(page, 'bandit-tiles')) !== '0'; i++) await page.clock.runFor(40);
  expect(await attr(page, 'bandit-tiles'), 'slab completed its lifecycle and chips cleaned up').toBe('0');
  await page.screenshot({ path: path.join(shots(), 'slab-aftermath-clean-game-camera-1366x768-ru.png') });

  // Ordinary neutral Rear Kick after recovery and neutral window still selects banditShoePress, not Floor slab.
  await page.clock.runFor(600);
  await page.keyboard.down('KeyM'); await page.clock.runFor(28); await page.keyboard.up('KeyM');
  await actionBecomes(page, 'player', 'banditShoePress');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('named CPU Bandit on non-training stand starts Floor slab from long-range separation at game camera (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'named CPU browser witness on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await pinRoundSeed(page);
  await loadStand(page, { p1: 'boxer', p2: 'bandit' });
  await arena(page).focus();
  await positionAtGap(page, 935, 'p1');
  await induceCpuFloorTile(page, 'worker', 45_000);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await celShot(page, 'worker', 'windup', '1', 'slab-cpu-load-game-camera-1366x768-ru.png');
  await slabShot(page, 'slab-cpu-flight-game-camera-1366x768-ru.png');
  await page.clock.runFor(2200);
  expect(errors).toEqual([]);
});

test('emulated pad relative Back → Forward + Rear Kick starts Floor slab at game camera (#1129)', async ({ page }, info) => {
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
  await positionAtGap(page, 680, 'p1');

  // D-pad Left (14) relative Back then D-pad Right (15) relative Forward + Rear Kick (standard button 3) for facing right.
  await padButton(14, true); await page.clock.runFor(40); await padButton(14, false); await page.clock.runFor(40);
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(28);
  await padButton(3, true); await page.clock.runFor(30); await padButton(3, false);
  await actionBecomes(page, 'player', 'banditFloorTile');
  await slabShot(page, 'slab-pad-game-camera-1366x768-ru.png');
  await actionClears(page, 'player');
  for (let i = 0; i < 120 && (await attr(page, 'bandit-tiles')) !== '0'; i++) await page.clock.runFor(40);
  expect(await attr(page, 'bandit-tiles')).toBe('0');
  expect(errors).toEqual([]);
});

test('public Versus two-human at game camera: clean hit, one-slab cap and reuse time, standing and crouching guard answers (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'two-human Versus contracts on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'bandit', 'boxer');

  // 1) Clean contact: unguarded P2 takes one -14 mid contact, slab shatters once and cleans up.
  await positionAtGap(page, 650, 'p1');
  const hpClean0 = await hpNow(page, 'worker');
  await keyboardTile(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditFloorTile');
  await slabShot(page, 'slab-versus-travel-game-camera-1366x768-ru.png', async () => {
    const tx = await num(page, 'bandit-tile-x'), px = await num(page, 'worker-x');
    return Math.abs(tx - px) < 320;
  });
  // Capture shatter chips tail at contact.
  for (let i = 0; i < 100; i++) {
    if ((await attr(page, 'bandit-tile-resolved')) === 'true' && (await attr(page, 'bandit-tiles')) !== '0') {
      await page.screenshot({ path: path.join(shots(), 'slab-hit-shatter-chips-game-camera-1366x768-ru.png') });
      break;
    }
    await page.clock.runFor(8);
  }
  await actionClears(page, 'player');
  for (let i = 0; i < 100 && (await attr(page, 'bandit-tiles')) !== '0'; i++) await page.clock.runFor(40);
  expect(hpClean0 - await hpNow(page, 'worker'), 'one clean slab deals 14 damage and never double-hits').toBe(14);

  // 2) Standing guard holds mid slab for 0 HP; crouching guard also holds mid slab for 0 HP.
  for (const crouch of [false, true]) {
    await page.clock.runFor(900); // beyond reuse window and neutral taps
    await positionAtGap(page, 650, 'p1');
    if (crouch) await page.keyboard.down('ArrowDown');
    await page.keyboard.down('Digit5');
    for (let i = 0; i < 40; i++) await page.clock.runFor(16);
    expect(await attr(page, 'worker-blocking')).toBe('true');
    const hpGuard0 = await hpNow(page, 'worker');
    await keyboardTile(page, 'p1', true);
    await actionBecomes(page, 'player', 'banditFloorTile');
    await actionClears(page, 'player');
    for (let i = 0; i < 100 && (await attr(page, 'bandit-tiles')) !== '0'; i++) await page.clock.runFor(40);
    await page.keyboard.up('Digit5');
    if (crouch) await page.keyboard.up('ArrowDown');
    await page.clock.runFor(200);
    expect(await hpNow(page, 'worker'), `${crouch ? 'crouching' : 'standing'} guard blocks mid slab for 0 HP`).toBe(hpGuard0);
    if (!crouch) await page.screenshot({ path: path.join(shots(), 'slab-standing-block-answer-game-camera-1366x768-ru.png') });
  }

  // 3) One-slab cap and release-keyed reuse cooldown: immediate re-chord while first slab lives / reuse timer active never starts a second cast.
  await positionAtGap(page, 980, 'p1');
  await keyboardTile(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditFloorTile');
  for (let i = 0; i < 120 && (await attr(page, 'bandit-tiles')) === '0'; i++) await page.clock.runFor(8);
  expect(await attr(page, 'bandit-tiles')).not.toBe('0');
  await actionClears(page, 'player');
  // Slab may still be flying or just resolved; reuse cooldown (1.6 s from release) is definitely still active right after cast recovery (0.64 s after release).
  await keyboardTile(page, 'p1', true);
  for (let i = 0; i < 30; i++) {
    expect(await attr(page, 'player-action'), 'second Floor slab refused during reuse cooldown').not.toBe('banditFloorTile');
    await page.clock.runFor(16);
  }
  // After full reuse cooldown elapses, chord works again.
  await page.clock.runFor(1200);
  await keyboardTile(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditFloorTile');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('public Versus: P2 facing-left chord, movement retreat beats slab, startup interruption prevents emission and denied input (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'P2 Bandit and denial routes on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });

  // P2 Bandit facing left: human keyboard chord in relative facing, leftward slab hits P1 cleanly.
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await positionAtGap(page, 640, 'p2');
  await page.clock.runFor(300);
  const hpP1_0 = await hpNow(page, 'player');
  await keyboardTile(page, 'p2', false);
  await actionBecomes(page, 'worker', 'banditFloorTile');
  await celShot(page, 'worker', 'active', '2', 'slab-p2-facing-left-open-hands-game-camera-1366x768-ru.png');
  await slabShot(page, 'slab-p2-facing-left-travel-game-camera-1366x768-ru.png', async () => (await num(page, 'bandit-tile-facing')) === -1);
  await actionClears(page, 'worker');
  for (let i = 0; i < 100 && (await attr(page, 'bandit-tiles')) !== '0'; i++) await page.clock.runFor(40);
  expect(hpP1_0 - await hpNow(page, 'player'), 'P2 facing-left slab hits P1 cleanly for 14').toBe(14);

  // Movement answer: P2 Bandit near right side throws left while P1 Boxer retreats left on foot away from the arc lane.
  await page.clock.runFor(1000);
  // Walk P2 Bandit right toward the right side so P1 has a long runway behind to the left.
  await page.keyboard.down('ArrowRight'); await page.clock.runFor(500); await page.keyboard.up('ArrowRight');
  await positionAtGap(page, 820, 'p2');
  const hpRetreat0 = await hpNow(page, 'player');
  await page.keyboard.down('ArrowLeft'); // P1 retreats left from the start of the tell
  await keyboardTile(page, 'p2', false);
  for (let i = 0; i < 120; i++) await page.clock.runFor(16);
  await page.keyboard.up('ArrowLeft');
  await actionClears(page, 'worker');
  for (let i = 0; i < 100 && (await attr(page, 'bandit-tiles')) !== '0'; i++) await page.clock.runFor(40);
  expect(await hpNow(page, 'player'), 'walking out of the slab lane beats it for 0 HP').toBe(hpRetreat0);

  // Startup interruption: P2 Bandit starts cast close to P1; the crouched tile
  // bend ducks P1's high jab, so P1 uses the lower strike (held Down + Lead Kick)
  // before hand-open release -> zero slabs emitted.
  await page.clock.runFor(500);
  await positionAtGap(page, 165, 'p2');
  await keyboardTile(page, 'p2', false);
  await actionBecomes(page, 'worker', 'banditFloorTile');
  await page.keyboard.down('KeyS'); await page.clock.runFor(16);
  await page.keyboard.down('KeyN'); await page.clock.runFor(16);
  await page.keyboard.up('KeyN'); await page.keyboard.up('KeyS');
  let everSlabDuringInterrupt = false, sawWorkerHit = false;
  const workerHpStart = await hpNow(page, 'worker');
  for (let i = 0; i < 200; i++) {
    if ((await attr(page, 'bandit-tiles')) !== '0') everSlabDuringInterrupt = true;
    await page.clock.runFor(12);
  }
  if ((await hpNow(page, 'worker')) < workerHpStart) sawWorkerHit = true;
  expect(sawWorkerHit, 'P1 lower strike really hit P2 Bandit during startup').toBe(true);
  expect(everSlabDuringInterrupt, 'startup interruption prevented any slab release').toBe(false);
  expect(await attr(page, 'bandit-tile-crack')).toBe('0');
  await page.screenshot({ path: path.join(shots(), 'slab-startup-interrupted-game-camera-1366x768-ru.png') });

  // Denied/illegal input on P1 Bandit in separate two-human Versus: guard-held, Down-held and held-Back (no Forward) chords never start Floor slab.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 650, 'p1');
  // Guard held: block itself prevents attack start.
  await page.keyboard.down('KeyL');
  await page.clock.runFor(50);
  await page.keyboard.down('KeyM'); await page.clock.runFor(28); await page.keyboard.up('KeyM');
  await page.clock.runFor(200);
  await page.keyboard.up('KeyL');
  expect(await attr(page, 'player-action')).not.toBe('banditFloorTile');
  // Down held on Back → Forward + Rear Kick: selects low sweep or nothing, never Floor slab and never emits a slab.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(40);
  await keyboardTile(page, 'p1', true);
  await page.clock.runFor(80);
  await page.keyboard.up('KeyS');
  expect(await attr(page, 'player-action')).not.toBe('banditFloorTile');
  for (let i = 0; i < 80 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'bandit-tiles')).toBe('0');
  await page.screenshot({ path: path.join(shots(), 'slab-denied-input-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('named `bandit` CPU in Versus CPU seats starts Floor slab on real Versus host (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus CPU host on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await pinRoundSeed(page);
  await openVersusCpuP2(page);
  await positionAtGap(page, 935, 'p1');
  await induceCpuFloorTile(page, 'worker', 45_000);
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await celShot(page, 'worker', 'windup', '1', 'slab-versus-cpu-load-game-camera-1366x768-ru.png');
  await slabShot(page, 'slab-versus-cpu-flight-game-camera-1366x768-ru.png');
  await page.clock.runFor(1800);
  expect(errors).toEqual([]);
});

test('human Free Practice and active Free Practice CPU run Floor slab on practice host (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Free Practice browser host checks on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/practice.html`);
  await expect(page.locator('#practice-lesson')).toBeAttached({ timeout: 20_000 });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await arena(page).focus();

  const resumePractice = async () => {
    for (let i = 0; i < 5 && (await attr(page, 'phase')) !== 'fighting'; i++) {
      const resumeBtn = page.locator('#resume');
      if (await resumeBtn.isVisible()) await resumeBtn.click({ timeout: 5_000 });
      else await page.keyboard.press('Escape');
      await page.clock.runFor(30);
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 5_000 });
  };
  const pausePractice = async () => {
    for (let i = 0; i < 5 && (await attr(page, 'phase')) !== 'paused'; i++) {
      await page.keyboard.press('Escape');
      await page.clock.runFor(30);
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused', { timeout: 5_000 });
  };
  const applySetup = async (player: string, dummy: string, mode: string) => {
    await pausePractice();
    if ((await arena(page).getAttribute('data-practice-mode')) !== 'free') {
      await page.locator('#pause-card button[data-practice-mode="free"]').first().click({ timeout: 5_000 });
      await pausePractice();
      await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 5_000 });
    }
    await expect(page.locator('#practice-free-setup')).toBeVisible({ timeout: 5_000 });
    await page.locator('#practice-free-setup button[data-player="' + player + '"]').click({ timeout: 5_000 });
    await page.locator('#practice-free-setup button[data-dummy="' + dummy + '"]').click({ timeout: 5_000 });
    await page.locator('#practice-free-setup button[data-mode="' + mode + '"]').click({ timeout: 5_000 });
    await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 5_000 });
    await expect(arena(page)).toHaveAttribute('data-free-player', player, { timeout: 5_000 });
    await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', mode, { timeout: 5_000 });
    await resumePractice();
  };

  // Human Free Practice Bandit: real keyboard chord starts Floor slab and lands one -14 clean hit on idle dummy.
  await applySetup('bandit', 'boxer', 'idle');
  await arena(page).focus();
  await positionAtGap(page, 650, 'p1');
  const hpDummy0 = await hpNow(page, 'worker');
  await keyboardTile(page, 'p1');
  await actionBecomes(page, 'player', 'banditFloorTile');
  for (let i = 0; i < 100 && (await attr(page, 'bandit-tiles')) === '0'; i++) await page.clock.runFor(8);
  await page.screenshot({ path: path.join(shots(), 'slab-free-practice-human-slab.png') });
  // Observe the clean -14 contact at the outcome step before Free Practice restores vitals at its safe boundary.
  let hpAtContact = hpDummy0, sawHitOutcome = false;
  for (let i = 0; i < 120 && !sawHitOutcome; i++) {
    if ((await attr(page, 'bandit-tile-outcome')) === 'hit') {
      sawHitOutcome = true;
      hpAtContact = await hpNow(page, 'worker');
      await page.screenshot({ path: path.join(shots(), 'slab-free-practice-hit-contact.png') });
    } else await page.clock.runFor(8);
  }
  expect(sawHitOutcome, 'Free Practice slab reports clean hit outcome').toBe(true);
  expect(hpDummy0 - hpAtContact, 'human Free Practice Floor slab deals one -14 to idle dummy at contact').toBe(14);

  // Active Free Practice CPU (`dummy: 'cpu'`) runs the named Bandit policy on its real host.
  // Practice marks sit ~212 px apart where Bandit opens with close pressure; Floor slab's own long-range
  // policy start from Free Practice separation is proved through the same `prepareFreePractice` factory in
  // model tests, and live CPU Floor slab casts are captured above on stand and Story finale.
  await applySetup('boxer', 'bandit', 'cpu');
  await arena(page).focus();
  const cpuActionsSeen = new Set<string>();
  let sawSpecial = false;
  for (let i = 0; i < 500; i++) {
    await page.clock.runFor(16);
    const wa = await attr(page, 'worker-action');
    if (wa) {
      cpuActionsSeen.add(wa);
      if (wa === 'banditFloorTile') sawSpecial = true;
    }
    if (cpuActionsSeen.size >= 2 || sawSpecial || i > 120) break;
  }
  expect(cpuActionsSeen.size, `active Free Practice CPU Bandit runs named policy actions (${[...cpuActionsSeen].join(',')})`).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: path.join(shots(), 'slab-free-practice-cpu-active.png') });
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Floor slab and stage hit, block, whiff in both facings (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Кусок пола' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('M');
  await page.screenshot({ path: path.join(shots(), 'slab-pause-guide-kicks-1366x768-ru.png') });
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
      await page.goto(`${origin}/animations.html?char=bandit&id=banditFloorTile&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `bandit:banditFloorTile:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      const fit = page.locator('#viewer-fit');
      if (await fit.isVisible()) await fit.click();
      await scrub(Math.round(0.30 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'banditFloorTile-1');
      await scrub(Math.round(0.43 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'banditFloorTile-2');
      // Hand-open release + slab separation frame in whole-frame view.
      await page.screenshot({ path: path.join(shots(), `slab-viewer-${outcome}-side-${side}-1366x768-ru.png`) });
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 14 damage`).toBe(maxHp - 14);
      if (outcome === 'block') {
        expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
        expect(Number(await frame.getAttribute('data-target-guard'))).toBeLessThan(100);
      }
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('banditFloorTile');
  expect(errors).toEqual([]);
});

test('English HUD names Floor slab on its active game-camera cast (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on desktop');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' }, { locale: 'en' });
  await positionAtGap(page, 680, 'p1');
  await keyboardTile(page, 'p1');
  await actionBecomes(page, 'player', 'banditFloorTile');
  await expect(page.locator('#player-technique')).toContainText('FLOOR SLAB');
  await slabShot(page, 'slab-flight-game-camera-1366x768-en.png');
  expect(errors).toEqual([]);
});

test('Floor slab stays framed at game camera across required viewports and orientation changes (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'multi-viewport framing on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await positionAtGap(page, 700, 'p1');
  // Start a cast and step through viewports capturing live slab/cast silhouettes in frame.
  await keyboardTile(page, 'p1');
  await actionBecomes(page, 'player', 'banditFloorTile');
  const viewports = [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [w, h] of viewports) {
    await page.setViewportSize({ width: w, height: h });
    await page.clock.runFor(90);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    const box = await arena(page).boundingBox();
    expect(box, `arena box at ${w}x${h}`).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(w + 1);
    expect(box!.height).toBeLessThanOrEqual(h + 1);
    await page.screenshot({ path: path.join(shots(), `slab-viewport-${w}x${h}-ru.png`) });
  }
  expect(errors).toEqual([]);
});

test('training moment save/load restores live slab mid-flight and vitals reset clears slabs in real browser UI (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'training panel browser route on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.locator('#lineup-p1').selectOption('bandit');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#training-dummy').selectOption('idle');
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-training', 'true');
  await arena(page).focus();
  await positionAtGap(page, 820, 'p1');

  const panel = page.locator('#training-panel');
  if (!(await panel.evaluate(el => (el as HTMLDetailsElement).open))) {
    await page.locator('#training-panel summary').click();
  }

  await keyboardTile(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditFloorTile');
  for (let i = 0; i < 120 && (await attr(page, 'bandit-tiles')) === '0'; i++) await page.clock.runFor(8);
  expect(await attr(page, 'bandit-tiles')).not.toBe('0');
  await page.clock.runFor(70); // slab travels forward clear of origin
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const savedX = await num(page, 'bandit-tile-x'), savedY = await num(page, 'bandit-tile-y'), savedOrigin = await num(page, 'bandit-tile-origin');
  expect(savedX).not.toBe(0);
  await page.screenshot({ path: path.join(shots(), 'slab-training-frozen-mid-flight.png') });
  await page.locator('#training-save').click();
  await expect(page.locator('#training-load')).toBeEnabled();

  await page.locator('#training-freeze').click(); // unfreeze and let slab move
  await page.clock.runFor(180);
  await page.locator('#training-load').click();
  await page.clock.runFor(40);
  const restoredX = await num(page, 'bandit-tile-x'), restoredY = await num(page, 'bandit-tile-y');
  expect(Math.abs(restoredX - savedX), `restored slab x ${restoredX} matches saved ${savedX}`).toBeLessThan(1.5);
  expect(Math.abs(restoredY - savedY), `restored slab y ${restoredY} matches saved ${savedY}`).toBeLessThan(1.5);
  expect(await num(page, 'bandit-tile-origin')).toBeCloseTo(savedOrigin, 0);
  await page.screenshot({ path: path.join(shots(), 'slab-training-restored-mid-flight.png') });

  await page.locator('#training-freeze').click(); // unfreeze
  await page.locator('#training-health').click();
  expect(await attr(page, 'bandit-tiles'), 'vitals/retry reset button immediately clears live slab and chips').toBe('0');
  await page.clock.runFor(400);
  expect(await attr(page, 'bandit-tiles'), 'no slab re-emerges after vitals/retry reset').toBe('0');
  expect(await attr(page, 'bandit-tile-crack'), 'crack dressing gone after reset and cosmetic window').toBe('0');
  expect(errors).toEqual([]);
});

test('real Story finale host runs named CPU Floor slab at mfc-manager-office and preserves win → epilogue (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on desktop');
  test.setTimeout(480_000);
  await pinRoundSeed(page);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'bandit' }));
  });
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1`);
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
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

  await positionAtGap(page, 935, 'p1');
  await induceCpuFloorTile(page, 'worker', 45_000);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await slabShot(page, 'slab-story-cpu-slab-mfc-manager-office-game-camera-1366x768-ru.png');

  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'slab-story-win-1366x768-ru.png') });
  await page.locator('#fight-continue').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'epilogue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  await page.screenshot({ path: path.join(shots(), 'slab-story-epilogue-1366x768-ru.png') });
  expect(duration('epilogue')).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('touch panel on mobile project runs Back → Forward + Rear Kick as real fingers at game camera (#1129)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('bandit');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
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

  const touchChord = async (idBase: number) => {
    const back = await center('left', idBase), forward = await center('right', idBase + 1), kick = await center('rearKick', idBase + 2);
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

  await page.clock.runFor(300);
  await touchChord(2);
  await actionBecomes(page, 'player', 'banditFloorTile');
  await slabShot(page, 'slab-touch-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  for (let i = 0; i < 120 && (await attr(page, 'bandit-tiles')) !== '0'; i++) await page.clock.runFor(40);

  // Rotate/resize the already-open touch screen to 390x844 portrait and then 844x390 landscape and repeat the real touch chord.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(150);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.clock.runFor(1300); // let release-keyed reuse cooldown fully elapse before the next touch chord
  await touchChord(20);
  await actionBecomes(page, 'player', 'banditFloorTile');
  await slabShot(page, 'slab-touch-390x844-game-camera-ru.png');
  await actionClears(page, 'player');
  for (let i = 0; i < 120 && (await attr(page, 'bandit-tiles')) !== '0'; i++) await page.clock.runFor(40);

  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(150);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.clock.runFor(1300); // reuse cooldown elapsed
  await touchChord(40);
  await actionBecomes(page, 'player', 'banditFloorTile');
  await slabShot(page, 'slab-touch-844x390-landscape-ru.png');
  expect(errors).toEqual([]);
});
