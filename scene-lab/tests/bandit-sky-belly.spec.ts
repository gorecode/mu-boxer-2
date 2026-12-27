import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Sky Belly («Пузом с потолка», #1127) on real browser hosts at game camera:
 * real keyboard, emulated-pad and CDP touch Forward → Back + Rear Kick in both
 * facings with the approved specials-v1 cels and landing-dust layer; full sprite
 * exit above the viewport at unchanged scale while the camera stays on the arena;
 * exit-snapshotted landing X announced by a locked floor marker before descent;
 * visible belly-first re-entry and one small -14 overhead landing hit; standard
 * standing guard blocks while low guard fails and walk-out beyond the locked
 * marker misses; startup interruption, denied/illegal input, pause/hitstop and
 * training moment restore while airborne, retry cleanup, named `bandit` CPU on
 * stand and real Story finale at `mfc-manager-office` with win → epilogue, viewer
 * hit/block/whiff in both facings, and responsive/orientation viewports.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1127');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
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

async function gap(page: Page): Promise<number> {
  return Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 10): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 240; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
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

/** Walks P1 with real keyboard only until within `target` gap of a passive/AI P2. */
async function walkP1ToGap(page: Page, target: number, tolerance = 25): Promise<void> {
  for (let i = 0; i < 300; i++) {
    const px = Number(await attr(page, 'player-x')), wx = Number(await attr(page, 'worker-x'));
    const g = Math.abs(wx - px);
    if (Math.abs(g - target) <= tolerance) break;
    const moveRight = g > target ? wx > px : wx < px;
    const key = moveRight ? 'KeyD' : 'KeyA';
    await page.keyboard.down(key);
    await page.clock.runFor(40);
    await page.keyboard.up(key);
    await page.clock.runFor(24);
  }
  await page.clock.runFor(300); // settle to a genuine standstill beyond direction windows
}

/** Real keyboard relative Forward → Back + Rear Kick on the chosen human seat. */
async function keyboardSky(page: Page, seat: 'p1' | 'p2' = 'p1'): Promise<void> {
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await arena(page).getAttribute(`data-${meSeat}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing)
    : (Number(await attr(page, `${otherSeat}-x`)) >= Number(await attr(page, `${meSeat}-x`)) ? 1 : -1);
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const rearKey = seat === 'p1' ? 'KeyM' : 'Digit4';
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(36);
  await page.keyboard.up(fwdKey);
  await page.clock.runFor(36);
  await page.keyboard.down(backKey);
  await page.clock.runFor(36);
  await page.keyboard.up(backKey);
  await page.clock.runFor(24);
  await page.keyboard.down(rearKey);
  await page.clock.runFor(28);
  await page.keyboard.up(rearKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<void> {
  for (let i = 0; i < 90; i++) {
    if ((await attr(page, `${seat}-action`)) === value) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value);
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 320 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function shotWhen(page: Page, name: string, predicate: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 260; i++) {
    if (await predicate()) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(8);
  }
  throw new Error(`condition for screenshot ${name} never became true (action=${await attr(page, 'player-action')}, y=${await attr(page, 'player-y')}, t=${await attr(page, 'player-action-time')})`);
}

test.beforeAll(() => {
});

test('non-training stand at game camera: keyboard Sky Belly shows preload, climb, full sprite exit, locked marker, belly-first drop, one -14 hit and recovery (#1127)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera evidence on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await positionAtGap(page, 330, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  const hp0 = await hpNow(page, 'worker');

  await keyboardSky(page, 'p1');
  await actionBecomes(page, 'player', 'banditSkyBelly');
  await shotWhen(page, 'sky-preload-game-camera-1366x768-ru.png', async () => Number(await attr(page, 'player-action-time')) < 0.17);

  // Visible ascent at unchanged world scale before exit.
  await shotWhen(page, 'sky-ascent-game-camera-1366x768-ru.png', async () => {
    const y = Number(await attr(page, 'player-y')), t = Number(await attr(page, 'player-action-time'));
    return t > 0.2 && t < 0.42 && y > 100 && y < 650;
  });

  // Locked marker announced while the whole sprite is above the viewport (hidden hold, before descent).
  await shotWhen(page, 'sky-marker-hidden-offscreen-p1-game-camera-1366x768-ru.png', async () => {
    const land = await attr(page, 'player-sky-landing'), y = Number(await attr(page, 'player-y')), t = Number(await attr(page, 'player-action-time'));
    return land !== '' && y > 900 && t < 1.18;
  });
  const lockX = Number(await attr(page, 'player-sky-landing'));
  expect(lockX).toBeGreaterThan(0);
  // While offscreen and holding the marker before descent, root X holds lockX.
  for (let i = 0; i < 8; i++) {
    const t = Number(await attr(page, 'player-action-time'));
    if (t >= 1.18) break;
    expect(Math.abs(Number(await attr(page, 'player-x')) - lockX)).toBeLessThan(1.5);
    expect(Math.abs(Number(await attr(page, 'player-sky-landing')) - lockX)).toBeLessThan(0.2);
    await page.clock.runFor(40);
  }

  // Visible belly-first re-entry above the marker.
  await shotWhen(page, 'sky-descent-belly-first-p1-game-camera-1366x768-ru.png', async () => {
    const y = Number(await attr(page, 'player-y')), t = Number(await attr(page, 'player-action-time'));
    return t > 1.29 && t < 1.39 && y > 180 && y < 480;
  });

  // Landing impact cel with landing dust.
  await shotWhen(page, 'sky-landing-impact-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'player-action')) === 'banditSkyBelly' && t >= 1.425 && t < 1.55;
  });

  await actionClears(page, 'player');
  await page.clock.runFor(1100); // natural wake-up finishes
  expect(hp0 - await hpNow(page, 'worker'), 'stationary target takes exactly one -14 landing hit and wakes up').toBe(14);
  expect(await attr(page, 'player-sky-landing')).toBe('');
  expect(Number(await attr(page, 'player-y'))).toBe(0);

  // Stamps consumed: after a neutral window plain Rear Kick is ordinary banditShoePress, never a second Sky Belly.
  await page.clock.runFor(400);
  await page.keyboard.down('KeyM'); await page.clock.runFor(28); await page.keyboard.up('KeyM');
  await actionBecomes(page, 'player', 'banditShoePress');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('public Versus two-human at game camera: clean hit, walk-out beyond locked moving-target marker, standing guard vs low guard, walls (#1127)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'two-human Versus contracts on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'bandit', 'boxer');

  // 1) Stationary clean contact: one -14 overhead drop hit.
  await positionAtGap(page, 330, 'p1');
  const hpClean0 = await hpNow(page, 'worker');
  await keyboardSky(page, 'p1');
  await actionBecomes(page, 'player', 'banditSkyBelly');
  await shotWhen(page, 'sky-versus-hit-landing-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return t >= 1.425 && t < 1.55;
  });
  await actionClears(page, 'player');
  await page.clock.runFor(1200);
  expect(hpClean0 - await hpNow(page, 'worker'), 'clean drop deals one 14 damage and never double-hits').toBe(14);

  // 2) Main defensive answer: movement beyond the locked marker while target keeps moving.
  await page.clock.runFor(400);
  await positionAtGap(page, 330, 'p1');
  const hpWalk0 = await hpNow(page, 'worker');
  await keyboardSky(page, 'p1');
  await actionBecomes(page, 'player', 'banditSkyBelly');
  for (let i = 0; i < 200 && (await attr(page, 'player-sky-landing')) === ''; i++) await page.clock.runFor(8);
  const walkLockX = Number(await attr(page, 'player-sky-landing'));
  expect(walkLockX).toBeGreaterThan(0);
  const targetXAtLock = Number(await attr(page, 'worker-x'));
  // P2 walks toward the side with more wall room so runway never truncates the walk-out.
  const walkKey = (1385 - walkLockX) >= (walkLockX - 215) ? 'ArrowRight' : 'ArrowLeft';
  await page.keyboard.down(walkKey);
  let heldLock = true, movedTargetX = 0;
  for (let i = 0; i < 180; i++) {
    if ((await attr(page, 'player-action')) === 'banditSkyBelly' && Number(await attr(page, 'player-y')) > 0) {
      const curLockRaw = await attr(page, 'player-sky-landing');
      if (curLockRaw !== '' && Math.abs(Number(curLockRaw) - walkLockX) > 0.2) heldLock = false;
      movedTargetX = Math.max(movedTargetX, Math.abs(Number(await attr(page, 'worker-x')) - walkLockX));
    }
    if (i === 12) await page.screenshot({ path: path.join(shots(), 'sky-versus-walkout-marker-lock-game-camera-1366x768-ru.png') });
    await page.clock.runFor(16);
  }
  await page.keyboard.up(walkKey);
  await page.clock.runFor(600);
  expect(heldLock, 'marker X never moves while target walks away after exit').toBe(true);
  expect(movedTargetX, 'target genuinely walked away from locked marker').toBeGreaterThan(150);
  expect(Math.abs(targetXAtLock - walkLockX)).toBeLessThan(60);
  expect(await hpNow(page, 'worker'), 'walk-out beyond locked marker takes zero damage').toBe(hpWalk0);

  // 3) Standard standing guard blocks the overhead for 0 HP (whereas crouching low guard fails).
  await page.clock.runFor(400);
  await positionAtGap(page, 330, 'p1');
  await page.keyboard.down('Digit5'); // P2 standing block
  for (let i = 0; i < 40 && (await attr(page, 'worker-blocking')) !== 'true'; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-blocking')).toBe('true');
  const hpStand0 = await hpNow(page, 'worker');
  await keyboardSky(page, 'p1');
  await actionBecomes(page, 'player', 'banditSkyBelly');
  await shotWhen(page, 'sky-versus-standing-block-game-camera-1366x768-ru.png', async () => Number(await attr(page, 'player-action-time')) >= 1.43);
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  await page.keyboard.up('Digit5');
  expect(hpStand0 - await hpNow(page, 'worker'), 'standard standing guard blocks overhead for zero HP').toBe(0);

  await page.clock.runFor(500);
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('Digit5');
  for (let i = 0; i < 40 && (await attr(page, 'worker-blocking')) !== 'true'; i++) await page.clock.runFor(16);
  const hpLow0 = await hpNow(page, 'worker');
  await keyboardSky(page, 'p1');
  await actionBecomes(page, 'player', 'banditSkyBelly');
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  await page.keyboard.up('Digit5');
  await page.keyboard.up('ArrowDown');
  expect(hpLow0 - await hpNow(page, 'worker'), 'crouching low guard fails against the overhead').toBe(14);

  // 4) Near wall: locked landing X stays inside arena walls and landing completes legally.
  await page.clock.runFor(500);
  await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 120 && Number(await attr(page, 'worker-x')) < 1360; i++) await page.clock.runFor(24);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 200 && (await gap(page)) > 350; i++) await page.clock.runFor(24);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(420);
  await keyboardSky(page, 'p1');
  await actionBecomes(page, 'player', 'banditSkyBelly');
  await actionClears(page, 'player');
  const endX = Number(await attr(page, 'player-x'));
  expect(endX).toBeGreaterThanOrEqual(215);
  expect(endX).toBeLessThanOrEqual(1385);
  expect(errors).toEqual([]);
});

test('public Versus P2 Bandit facing-left keyboard chord, real startup interruption and denied/illegal inputs (#1127)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'P2 facing-left and denial evidence on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');

  await positionAtGap(page, 330, 'p2');
  const hpP1_0 = await hpNow(page, 'player');
  await keyboardSky(page, 'p2');
  await actionBecomes(page, 'worker', 'banditSkyBelly');
  await shotWhen(page, 'sky-versus-p2-facing-left-descent-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'worker-action-time')), y = Number(await attr(page, 'worker-y'));
    return (await attr(page, 'worker-action')) === 'banditSkyBelly' && t > 1.29 && t < 1.39 && y > 180;
  });
  await actionClears(page, 'worker');
  await page.clock.runFor(1100);
  expect(hpP1_0 - await hpNow(page, 'player'), 'P2 facing-left Sky Belly hits P1 for 14 cleanly').toBe(14);

  // Startup interruption: P2 Bandit starts close to P1; P1 Boxer jabs during preload -> no drop, no marker lock, no damage to P1.
  await page.clock.runFor(400);
  await positionAtGap(page, 150, 'p2');
  const hpP1BeforeInterrupt = await hpNow(page, 'player'), hpP2Before = await hpNow(page, 'worker');
  await keyboardSky(page, 'p2');
  await actionBecomes(page, 'worker', 'banditSkyBelly');
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  let everLockedAfterInterrupt = false;
  for (let i = 0; i < 220; i++) {
    if ((await attr(page, 'worker-sky-landing')) !== '') everLockedAfterInterrupt = true;
    await page.clock.runFor(12);
  }
  expect(await hpNow(page, 'worker'), 'P1 jab really hit P2 Bandit during preload').toBeLessThan(hpP2Before);
  expect(everLockedAfterInterrupt, 'interrupted takeoff never reaches exit lock').toBe(false);
  expect(await hpNow(page, 'player'), 'interrupted takeoff deals zero drop damage to P1').toBe(hpP1BeforeInterrupt);
  await page.screenshot({ path: path.join(shots(), 'sky-startup-interrupted-game-camera-1366x768-ru.png') });

  // Denied/illegal inputs on P1 (Bandit): guard-held, Down-held and airborne Rear Kick never start Sky Belly.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 330, 'p1');
  // Guard held
  await page.keyboard.down('KeyL');
  for (let i = 0; i < 30; i++) await page.clock.runFor(16);
  await page.keyboard.down('KeyM'); await page.clock.runFor(28); await page.keyboard.up('KeyM');
  await page.keyboard.up('KeyL');
  await page.clock.runFor(200);
  expect(await attr(page, 'player-action')).not.toBe('banditSkyBelly');
  // Down held after Forward → Back taps routes to sweep or refusal, never Sky Belly
  await page.clock.runFor(400);
  await page.keyboard.down('KeyD'); await page.clock.runFor(36); await page.keyboard.up('KeyD'); await page.clock.runFor(36);
  await page.keyboard.down('KeyA'); await page.clock.runFor(36); await page.keyboard.up('KeyA'); await page.clock.runFor(24);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(24);
  await page.keyboard.down('KeyM'); await page.clock.runFor(28); await page.keyboard.up('KeyM');
  await page.keyboard.up('KeyS');
  for (let i = 0; i < 10; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditSkyBelly');
    await page.clock.runFor(16);
  }
  await actionClears(page, 'player');
  await page.clock.runFor(500);
  // Airborne Rear Kick refuses
  await page.keyboard.down('Space'); await page.clock.runFor(30); await page.keyboard.up('Space');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyM'); await page.clock.runFor(28); await page.keyboard.up('KeyM');
  for (let i = 0; i < 30; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditSkyBelly');
    await page.clock.runFor(16);
  }
  await page.screenshot({ path: path.join(shots(), 'sky-denied-input-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('emulated pad relative Forward → Back + Rear Kick starts Sky Belly at game camera (#1127)', async ({ page }, info) => {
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
  await positionAtGap(page, 330, 'p1');

  // Pad D-pad Right (15) relative Forward then D-pad Left (14) relative Back + Rear Kick (button 3) for facing right.
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(40);
  await padButton(14, true); await page.clock.runFor(40); await padButton(14, false); await page.clock.runFor(24);
  await padButton(3, true); await page.clock.runFor(30); await padButton(3, false);
  await actionBecomes(page, 'player', 'banditSkyBelly');
  await shotWhen(page, 'sky-pad-marker-game-camera-1366x768-ru.png', async () => (await attr(page, 'player-sky-landing')) !== '');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('pause while airborne freezes the locked drop, resume completes it and retry clears flight and marker (#1127)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pause and retry browser evidence on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await positionAtGap(page, 330, 'p1');
  await keyboardSky(page, 'p1');
  for (let i = 0; i < 200 && (await attr(page, 'player-sky-landing')) === ''; i++) await page.clock.runFor(8);
  expect((await attr(page, 'player-sky-landing'))).not.toBe('');
  const y0 = Number(await attr(page, 'player-y')), t0 = Number(await attr(page, 'player-action-time')), lock0 = await attr(page, 'player-sky-landing');

  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.clock.runFor(600);
  expect(Number(await attr(page, 'player-y'))).toBe(y0);
  expect(Number(await attr(page, 'player-action-time'))).toBe(t0);
  expect(await attr(page, 'player-sky-landing')).toBe(lock0);

  await page.keyboard.press('Escape');
  await waitPhase(page, 'fighting');
  await shotWhen(page, 'sky-after-pause-descent-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return t > 1.29 && t < 1.4;
  });
  await actionClears(page, 'player');
  await page.clock.runFor(900);

  // Retry via pause menu mid-air clears action, elevation and marker.
  await page.clock.runFor(400);
  await keyboardSky(page, 'p1');
  for (let i = 0; i < 200 && Number(await attr(page, 'player-y')) < 100; i++) await page.clock.runFor(8);
  expect(Number(await attr(page, 'player-y'))).toBeGreaterThan(100);
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.locator('#pause-restart').click();
  await waitPhase(page, 'fighting');
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'player-sky-landing')).toBe('');
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  await page.screenshot({ path: path.join(shots(), 'sky-retry-clean-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('training moment save/load restores the airborne locked drop in real browser UI (#1127)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'training panel browser route on desktop');
  test.setTimeout(240_000);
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
  await positionAtGap(page, 330, 'p1');

  const panel = page.locator('#training-panel');
  if (!(await panel.evaluate(el => (el as HTMLDetailsElement).open))) {
    await page.locator('#training-panel summary').click();
  }

  await keyboardSky(page, 'p1');
  await actionBecomes(page, 'player', 'banditSkyBelly');
  for (let i = 0; i < 200 && (await attr(page, 'player-sky-landing')) === ''; i++) await page.clock.runFor(8);
  await page.clock.runFor(80); // into the locked marker hold
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const savedY = Number(await attr(page, 'player-y')), savedLock = await attr(page, 'player-sky-landing');
  expect(savedY).toBeGreaterThan(900);
  await page.locator('#training-save').click();
  await expect(page.locator('#training-load')).toBeEnabled();

  await page.locator('#training-freeze').click(); // unfreeze and let Bandit descend and land
  await page.clock.runFor(1000);
  await page.locator('#training-load').click();
  await page.clock.runFor(40);
  expect(Number(await attr(page, 'player-y'))).toBeCloseTo(savedY, 0);
  expect(await attr(page, 'player-sky-landing')).toBe(savedLock);
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true'); // training-load intentionally restores frozen for stepping
  await page.locator('#training-freeze').click(); // release into live play («ПУСТИТЬ»)
  await expect(arena(page)).toHaveAttribute('data-frozen', 'false');

  const hpAfterLoad0 = await hpNow(page, 'worker');
  await actionClears(page, 'player');
  await page.clock.runFor(400);
  expect(hpAfterLoad0 - await hpNow(page, 'worker'), 'restored airborne drop continues to one clean -14 landing').toBe(14);
  expect(await attr(page, 'player-y')).toBe('0.0');
  await page.screenshot({ path: path.join(shots(), 'sky-training-restored-landed-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('named CPU Bandit on non-training stand starts Sky Belly after observed mid-range lull (#1127)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'named CPU browser witness on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'boxer', p2: 'bandit' });
  await arena(page).focus();
  await walkP1ToGap(page, 330, 22);

  let sawStart = false;
  for (let i = 0; i < 1500 && !sawStart; i++) {
    await page.clock.runFor(16);
    if ((await attr(page, 'worker-action')) === 'banditSkyBelly') sawStart = true;
  }
  expect(sawStart, 'named CPU Bandit started Sky Belly from observed mid-range lull on stand').toBe(true);
  await shotWhen(page, 'sky-cpu-marker-game-camera-1366x768-ru.png', async () => (await attr(page, 'worker-sky-landing')) !== '');
  await actionClears(page, 'worker');
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Sky Belly and stage hit, block, whiff in both facings (#1127)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Пузом с потолка' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('M');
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
      await page.goto(`${origin}/animations.html?char=bandit&id=banditSkyBelly&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `bandit:banditSkyBelly:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      const fit = page.locator('#viewer-fit');
      if (await fit.isVisible()) await fit.click();
      await scrub(Math.round(0.3 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'banditSkyBelly-2'); // drop-ascent
      await scrub(Math.round(1.28 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'banditSkyBelly-3'); // drop-descent belly-first
      await page.screenshot({ path: path.join(shots(), `sky-viewer-${outcome}-side-${side}-1366x768-ru.png`) });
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
  expect(scenes).toContain('banditSkyBelly');
  expect(errors).toEqual([]);
});

test('English HUD names Sky Belly on its active game-camera drop (#1127)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on desktop');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' }, { locale: 'en' });
  await positionAtGap(page, 330, 'p1');
  await keyboardSky(page, 'p1');
  await actionBecomes(page, 'player', 'banditSkyBelly');
  await expect(page.locator('#player-technique')).toContainText('SKY BELLY DROP');
  await shotWhen(page, 'sky-descent-game-camera-1366x768-en.png', async () => Number(await attr(page, 'player-y')) > 900 && (await attr(page, 'player-sky-landing')) !== '');
  expect(errors).toEqual([]);
});

test('Sky Belly stays framed at game camera across required viewports and orientation changes while marker is live (#1127)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'multi-viewport framing on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await positionAtGap(page, 330, 'p1');
  await keyboardSky(page, 'p1');
  await actionBecomes(page, 'player', 'banditSkyBelly');
  for (let i = 0; i < 200 && (await attr(page, 'player-sky-landing')) === ''; i++) await page.clock.runFor(8);
  const lockX = Number(await attr(page, 'player-sky-landing'));

  for (const [w, h] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.clock.runFor(40);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    const box = await arena(page).boundingBox();
    expect(box, `arena box at ${w}x${h}`).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(w + 1);
    expect(box!.height).toBeLessThanOrEqual(h + 1);
    // Marker remains locked across orientation changes during the same drop while Bandit is still offscreen/airborne.
    if ((await attr(page, 'player-sky-landing')) !== '') {
      expect(Math.abs(Number(await attr(page, 'player-sky-landing')) - lockX)).toBeLessThan(0.2);
    }
    if ((w === 844 && h === 390) || (w === 320 && h === 568) || (w === 1920 && h === 1080)) {
      await page.screenshot({ path: path.join(shots(), `sky-viewport-${w}x${h}-ru.png`) });
    }
  }
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('real Story finale host runs named CPU Sky Belly at mfc-manager-office and preserves win → epilogue (#1127)', async ({ page }, info) => {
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

  // Bring human player to mid range with real keys and hold a visible neutral lull until named CPU Bandit commits.
  let sawStoryStart = false;
  for (let attempt = 0; attempt < 3 && !sawStoryStart; attempt++) {
    await walkP1ToGap(page, 330, 25);
    for (let i = 0; i < 1200 && !sawStoryStart; i++) {
      await page.clock.runFor(16);
      if ((await attr(page, 'worker-action')) === 'banditSkyBelly') sawStoryStart = true;
    }
  }
  expect(sawStoryStart, 'Story finale named Bandit policy started Sky Belly at mfc-manager-office').toBe(true);
  await shotWhen(page, 'sky-story-cpu-marker-mfc-manager-office-game-camera-1366x768-ru.png', async () => (await attr(page, 'worker-sky-landing')) !== '');

  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'sky-story-win-1366x768-ru.png') });
  await page.locator('#fight-continue').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'epilogue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  await page.screenshot({ path: path.join(shots(), 'sky-story-epilogue-1366x768-ru.png') });
  expect(duration('epilogue')).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('touch panel on mobile runs Forward → Back + Rear Kick as real fingers at game camera (#1127)', async ({ page }, info) => {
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
    const forward = await center('right', idBase), back = await center('left', idBase + 1), rear = await center('rearKick', idBase + 2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [back] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rear] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  // Position P2 dummy close enough through real touch walks or default stand gap: default stand gap is 740;
  // touch Forward steps P1 closer first (hold right button with real touch) to reach mid range.
  await page.clock.runFor(300);
  const fwd = await center('right', 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [fwd] });
  for (let i = 0; i < 120 && (await gap(page)) > 350; i++) await page.clock.runFor(24);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(400);

  await touchChord(2);
  await actionBecomes(page, 'player', 'banditSkyBelly');
  await shotWhen(page, 'sky-touch-360x800-marker-ru.png', async () => (await attr(page, 'player-sky-landing')) !== '');
  await actionClears(page, 'player');
  await page.screenshot({ path: path.join(shots(), 'sky-touch-360x800-aftermath-ru.png') });

  // Rotate/resize the already-open touch screen to 390x844 and repeat the real touch chord.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(150);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.clock.runFor(400);
  await touchChord(20);
  await actionBecomes(page, 'player', 'banditSkyBelly');
  await shotWhen(page, 'sky-touch-390x844-game-camera-ru.png', async () => (await attr(page, 'player-sky-landing')) !== '');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});
