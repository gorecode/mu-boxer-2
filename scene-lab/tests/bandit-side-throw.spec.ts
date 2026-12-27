import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Bandit's Close grab and side throw («На другую сторону», #1124) on real
 * browser hosts at game camera (`data-camera="on"`): real keyboard, emulated
 * gamepad and touch relative Forward → Back + Light in both facings with the
 * approved `specials-v1` grab-open/grab-hold/grab-turn/grab-release art plus
 * base idle-a recovery; front-only catch through held stand/low guard,
 * hand-socket hold, release arc to the other side, single -16 hit at release,
 * facing resolved after release, ordinary knockdown/wake-up, bounded same-side
 * wall fallback, back-step/interrupt/air/down rejection, whiff recovery, denied
 * inputs, pause/training moment restore during hold and retry cleanup; named
 * `bandit` CPU in Versus and Story finale at `mfc-manager-office` with preserved
 * win → epilogue; Free Practice human and active CPU; viewer hit/whiff in both
 * facings; RU/EN labels and required viewports/orientations/200% scale.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1124');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const text = (await page.locator(`#${seat}-hp`).innerText()).split('/')[0]!.trim();
  return Number(text);
};
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));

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

/** Fix the host Math.random draw for repeatable browser CPU-policy witnesses. */
const fixedSeed = (page: Page, seed = 6): Promise<void> =>
  page.addInitScript((value) => {
    Math.random = () => value / 0x100000000;
  }, seed).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { locale?: 'ru' | 'en'; seed?: number } = {}): Promise<void> {
  await settings(page, options);
  if (options.seed !== undefined) await fixedSeed(page, options.seed);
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

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string, options: { seed?: number } = {}): Promise<void> {
  await settings(page);
  if (options.seed !== undefined) await fixedSeed(page, options.seed);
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

async function openVersusCpuP2(page: Page, options: { seed?: number } = {}): Promise<void> {
  await settings(page);
  if (options.seed !== undefined) await fixedSeed(page, options.seed);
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

async function gap(page: Page): Promise<number> {
  return Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
}

/** Real keyboard-only positioning to `target` gap, keeping `who` on its current side of the opponent. */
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
    const towardOtherRight = otherX > meX;
    const moveRight = g > target ? towardOtherRight : !towardOtherRight;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(24);
    await page.keyboard.up(key);
    await page.clock.runFor(40);
  }
  await page.clock.runFor(360);
  return gap(page);
}

/** Real keyboard relative Forward → Back + Light on the chosen human seat (facing-relative). */
async function keyboardSideThrow(page: Page, seat: 'p1' | 'p2' = 'p1', options: { holdBack?: boolean } = {}): Promise<void> {
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await arena(page).getAttribute(`data-${meSeat}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing)
    : (Number(await attr(page, `${otherSeat}-x`)) >= Number(await attr(page, `${meSeat}-x`)) ? 1 : -1);
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const lightKey = seat === 'p1' ? 'KeyJ' : 'Digit1';
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(36);
  await page.keyboard.up(fwdKey);
  await page.clock.runFor(36);
  await page.keyboard.down(backKey);
  await page.clock.runFor(30);
  await page.keyboard.down(lightKey);
  await page.clock.runFor(28);
  await page.keyboard.up(lightKey);
  if (!(options.holdBack ?? false)) await page.keyboard.up(backKey);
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

async function waitWake(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 360; i++) {
    if ((await attr(page, `${seat}-reaction`)) === '' && (await attr(page, `${seat}-action`)) === '') return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-reaction`)).toBe('');
}

async function shotWhen(page: Page, name: string, predicate: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await predicate()) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(8);
  }
  throw new Error(`condition for screenshot ${name} never became true (player=${await attr(page, 'player-action')}@${await attr(page, 'player-action-time')}, worker=${await attr(page, 'worker-action')}@${await attr(page, 'worker-action-time')}, sideThrow=${await attr(page, 'side-throw')}, released=${await attr(page, 'side-throw-released')})`);
}

async function openStoryFinale(page: Page, options: { seed?: number } = {}): Promise<void> {
  if (options.seed !== undefined) await fixedSeed(page, options.seed);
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
}

async function restartStandClean(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.locator('#pause-restart').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

/** Holding low guard near CPU Bandit lets the named policy read the guard and start the throw. */
async function induceCpuSideThrow(page: Page): Promise<boolean> {
  const held = new Set<string>();
  const setHeld = async (next: readonly string[]) => {
    const nextSet = new Set(next);
    for (const k of [...held]) if (!nextSet.has(k)) { await page.keyboard.up(k); held.delete(k); }
    for (const k of nextSet) if (!held.has(k)) { await page.keyboard.down(k); held.add(k); }
  };
  try {
    for (let i = 0; i < 1800; i++) {
      const phase = await attr(page, 'phase');
      if (phase !== 'fighting') break;
      const wAction = await attr(page, 'worker-action');
      if (wAction === 'banditSideThrow') {
        await setHeld([]);
        return true;
      }
      const pAction = await attr(page, 'player-action'), pReaction = await attr(page, 'player-reaction');
      const px = await num(page, 'player-x'), wx = await num(page, 'worker-x'), g = Math.abs(wx - px);
      if (pAction !== '' || pReaction !== '') {
        await setHeld([]);
      } else if (g > 175) {
        await setHeld([wx > px ? 'KeyD' : 'KeyA']);
      } else if (g < 130) {
        await setHeld([wx > px ? 'KeyA' : 'KeyD']);
      } else {
        await setHeld(['KeyS', 'KeyL']);
      }
      await page.clock.runFor(12);
    }
    await setHeld([]);
    return (await attr(page, 'worker-action')) === 'banditSideThrow';
  } finally {
    for (const k of [...held]) await page.keyboard.up(k);
  }
}

test.beforeAll(() => {
});
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(15_000);
});

test('non-training stand at game camera: real keyboard Side Throw in both facings shows tell, hand-socket hold/turn, release arc, single -16 hit, facing flip and wake-up (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera evidence on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });

  // Facing right (+1) on P1.
  const gapR = await positionAtGap(page, 160, 'p1', 8);
  expect(gapR).toBeLessThan(185);
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  const hpR0 = await hpNow(page, 'worker');
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  await shotWhen(page, 'side-throw-open-tell-p1-facing-right-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return t >= 0.04 && t < 0.2;
  });
  await shotWhen(page, 'side-throw-grab-hold-p1-facing-right-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.21 && t < 0.35;
  });
  expect(await attr(page, 'side-throw-swap')).toBe('true');
  expect(await attr(page, 'side-throw-facing')).toBe('1');
  const catchXR = await num(page, 'player-x');
  expect(await attr(page, 'side-throw-landing')).toBe((catchXR - 200).toFixed(1));
  // Attached hold aligns the victim to the hold socket and lifts the torso to the hand.
  expect(await num(page, 'worker-x')).toBeCloseTo(catchXR + 137.2, 0);
  expect(await num(page, 'worker-y')).toBeCloseTo(14.9, 0);
  expect(await attr(page, 'worker-reaction')).toBe('heavy');
  expect(await hpNow(page, 'worker'), 'no damage lands before release').toBe(hpR0);
  await shotWhen(page, 'side-throw-grab-turn-p1-facing-right-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.35 && t < 0.45;
  });
  expect(await num(page, 'worker-y')).toBeCloseTo(117.4, 0);
  expect(await attr(page, 'player-facing'), 'facing stays unresolved through turn').toBe('1');
  await shotWhen(page, 'side-throw-release-arc-p1-facing-right-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    const tt = Number(await attr(page, 'transfer-time'));
    return (await attr(page, 'side-throw-released')) === 'true' && t >= 0.45 && t < 0.64 && tt > 0.02;
  });
  expect(hpR0 - await hpNow(page, 'worker'), 'one -16 release hit').toBe(16);
  expect(await attr(page, 'player-facing'), 'facing resolves only after release').toBe('1');
  expect(await attr(page, 'transfer')).toBe('worker');
  await shotWhen(page, 'side-throw-landed-recovery-p1-facing-right-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === '' && (await attr(page, 'player-action')) === 'banditSideThrow' && t >= 0.7;
  });
  expect(await attr(page, 'player-facing'), 'attacker resolves to the swapped side at landing').toBe('-1');
  expect(hpR0 - await hpNow(page, 'worker'), 'no extra damage during arc or landing').toBe(16);
  await actionClears(page, 'player');
  await waitWake(page, 'worker');
  const pX1 = await num(page, 'player-x'), wX1 = await num(page, 'worker-x');
  expect(wX1, 'victim lands on the opposite side').toBeLessThan(pX1);
  expect(pX1 - wX1).toBeGreaterThanOrEqual(139);
  expect(await hpNow(page, 'worker'), 'wake-up takes no second hit').toBe(hpR0 - 16);
  await page.screenshot({ path: path.join(shots(), 'side-throw-swapped-awake-p1-facing-right-game-camera-1366x768-ru.png') });

  // Facing left (-1) on P1 after the swap: walk on keys to a clean close gap and repeat.
  await page.clock.runFor(300);
  const gapL = await positionAtGap(page, 160, 'p1', 8);
  expect(gapL).toBeLessThan(185);
  await expect(arena(page)).toHaveAttribute('data-player-facing', '-1');
  const hpL0 = await hpNow(page, 'worker');
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  await shotWhen(page, 'side-throw-grab-hold-p1-facing-left-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.21 && t < 0.35;
  });
  expect(await attr(page, 'side-throw-swap')).toBe('true');
  await shotWhen(page, 'side-throw-release-arc-p1-facing-left-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw-released')) === 'true' && t >= 0.45 && t < 0.64;
  });
  expect(hpL0 - await hpNow(page, 'worker'), 'facing-left clean Side Throw deals one -16 hit').toBe(16);
  await actionClears(page, 'player');
  await waitWake(page, 'worker');
  await page.clock.runFor(200);
  const pX2 = await num(page, 'player-x'), wX2 = await num(page, 'worker-x');
  expect(wX2, 'second swap carries the victim back to the right side').toBeGreaterThan(pX2);
  expect(await attr(page, 'player-facing')).toBe('1');
  expect(hpL0 - await hpNow(page, 'worker')).toBe(16);
  await page.screenshot({ path: path.join(shots(), 'side-throw-swapped-awake-p1-facing-left-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Versus two-human at game camera: clean throw, beats held standing/low guard, back-step defense, startup interrupt and far whiff (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'two-human Versus contracts on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // 1) Clean hit at game camera.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 160, 'p1', 8);
  const hpClean0 = await hpNow(page, 'worker');
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  await shotWhen(page, 'side-throw-turn-versus-clean-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'player-action')) === 'banditSideThrow' && t >= 0.35 && t < 0.45 && (await attr(page, 'side-throw')) === 'player>worker';
  });
  await shotWhen(page, 'side-throw-versus-release-arc-game-camera-1366x768-ru.png', async () => (await attr(page, 'side-throw-released')) === 'true' && Number(await attr(page, 'transfer-time')) > 0.02);
  await actionClears(page, 'player');
  await waitWake(page, 'worker');
  expect(hpClean0 - await hpNow(page, 'worker'), 'clean throw lands exactly one -16 hit').toBe(16);
  expect(await num(page, 'worker-x'), 'clean throw swaps sides').toBeLessThan(await num(page, 'player-x'));
  expect(await attr(page, 'player-facing')).toBe('-1');

  // 2) Held standing guard is beaten by the valid catch (0 block).
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 160, 'p1', 8);
  await page.keyboard.down('Digit5');
  for (let i = 0; i < 40 && (await attr(page, 'worker-blocking')) !== 'true'; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-blocking'), 'P2 holds standing guard before the throw').toBe('true');
  const hpStand0 = await hpNow(page, 'worker');
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  await shotWhen(page, 'side-throw-versus-standing-guard-caught-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.22;
  });
  await page.keyboard.up('Digit5');
  await actionClears(page, 'player');
  await waitWake(page, 'worker');
  expect(hpStand0 - await hpNow(page, 'worker'), 'command throw beats held standing guard for full 16').toBe(16);
  expect(await num(page, 'worker-x')).toBeLessThan(await num(page, 'player-x'));

  // 3) Held low guard is also caught and beaten.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 160, 'p1', 8);
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('Digit5');
  for (let i = 0; i < 40 && (await attr(page, 'worker-blocking')) !== 'true'; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-blocking'), 'P2 holds low guard before the throw').toBe('true');
  const hpLow0 = await hpNow(page, 'worker');
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  await shotWhen(page, 'side-throw-versus-low-guard-caught-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.22;
  });
  await page.keyboard.up('Digit5');
  await page.keyboard.up('ArrowDown');
  await actionClears(page, 'player');
  await waitWake(page, 'worker');
  expect(hpLow0 - await hpNow(page, 'worker'), 'command throw beats held low guard for full 16').toBe(16);

  // 4) Intended defensive answer: back step away during the open-arms tell defeats the catch.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 160, 'p1', 8);
  const hpBack0 = await hpNow(page, 'worker');
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  await page.keyboard.down('ArrowRight');
  let caughtOnBackstep = false;
  for (let i = 0; i < 35; i++) {
    await page.clock.runFor(12);
    if ((await attr(page, 'side-throw')) !== '') caughtOnBackstep = true;
  }
  await page.keyboard.up('ArrowRight');
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) === 'banditSideThrow'; i++) {
    if ((await attr(page, 'side-throw')) !== '') caughtOnBackstep = true;
    await page.clock.runFor(12);
  }
  expect(caughtOnBackstep, 'walking back during the tell defeats the short catch').toBe(false);
  expect(await hpNow(page, 'worker'), 'back-step miss deals zero damage').toBe(hpBack0);
  await actionClears(page, 'player');
  await page.screenshot({ path: path.join(shots(), 'side-throw-versus-backstep-miss-game-camera-1366x768-ru.png') });

  // 5) Real early startup interruption by P2 Boxer Light stops the throw before catch.
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  await positionAtGap(page, 160, 'p2', 8);
  const hpBanditBefore = await hpNow(page, 'worker'), hpBoxerBefore = await hpNow(page, 'player');
  await keyboardSideThrow(page, 'p2');
  await actionBecomes(page, 'worker', 'banditSideThrow');
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(28);
  await page.keyboard.up('KeyJ');
  let throwAfterInterrupt = false, caughtAfterInterrupt = false;
  for (let i = 0; i < 100; i++) {
    await page.clock.runFor(12);
    if ((await attr(page, 'worker-action')) === 'banditSideThrow' && i > 12) throwAfterInterrupt = true;
    if ((await attr(page, 'side-throw')) !== '') caughtAfterInterrupt = true;
  }
  expect(await hpNow(page, 'worker'), 'P1 real Light hit P2 Bandit during startup').toBeLessThan(hpBanditBefore);
  expect(throwAfterInterrupt, 'interrupted throw never resumes').toBe(false);
  expect(caughtAfterInterrupt, 'interrupted throw never catches').toBe(false);
  expect(await hpNow(page, 'player'), 'interrupted throw deals zero damage').toBe(hpBoxerBefore);
  await page.screenshot({ path: path.join(shots(), 'side-throw-versus-startup-interrupted-game-camera-1366x768-ru.png') });

  // 6) Far whiff runs through to recovery with no catch, no transfer and no damage.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 340, 'p1', 8);
  const hpWhiff0 = await hpNow(page, 'worker');
  const facingWhiff = await attr(page, 'player-facing');
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  let caughtOnWhiff = false, transferOnWhiff = false;
  for (let i = 0; i < 180 && (await attr(page, 'player-action')) === 'banditSideThrow'; i++) {
    if ((await attr(page, 'side-throw')) !== '') caughtOnWhiff = true;
    if ((await attr(page, 'transfer')) !== '') transferOnWhiff = true;
    await page.clock.runFor(8);
  }
  expect(caughtOnWhiff, 'far whiff never catches').toBe(false);
  expect(transferOnWhiff, 'far whiff never transfers').toBe(false);
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  expect(await hpNow(page, 'worker'), 'far whiff deals zero HP').toBe(hpWhiff0);
  expect(await attr(page, 'player-facing'), 'whiff does not resolve a side swap').toBe(facingWhiff);
  await page.screenshot({ path: path.join(shots(), 'side-throw-versus-whiff-recovered-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Versus P2 Bandit facing-left clean throw, denied inputs, and same-side bounded fallback at both walls (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'P2, denial and wall evidence on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // 1) P2 Bandit facing left clean Side Throw with real P2 keyboard chord.
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await positionAtGap(page, 160, 'p2', 8);
  const hpP1_0 = await hpNow(page, 'player');
  await keyboardSideThrow(page, 'p2');
  await actionBecomes(page, 'worker', 'banditSideThrow');
  await shotWhen(page, 'side-throw-versus-p2-facing-left-turn-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'worker-action-time'));
    return (await attr(page, 'side-throw')) === 'worker>player' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.35 && t < 0.45;
  });
  expect(await attr(page, 'side-throw-swap')).toBe('true');
  expect(await attr(page, 'worker-facing')).toBe('-1');
  await shotWhen(page, 'side-throw-versus-p2-facing-left-release-game-camera-1366x768-ru.png', async () => (await attr(page, 'worker-action')) === 'banditSideThrow' && (await attr(page, 'side-throw-released')) === 'true');
  await actionClears(page, 'worker');
  await waitWake(page, 'player');
  expect(hpP1_0 - await hpNow(page, 'player'), 'P2 facing-left throw deals one -16 hit').toBe(16);
  expect(await num(page, 'player-x'), 'victim lands on the other side to the right of P2 Bandit').toBeGreaterThan(await num(page, 'worker-x'));
  expect(await attr(page, 'worker-facing'), 'P2 Bandit resolves facing after release').toBe('1');
  await page.screenshot({ path: path.join(shots(), 'side-throw-versus-p2-facing-left-landed-game-camera-1366x768-ru.png') });

  // 2) Denied/illegal inputs on P1 Bandit: guard held and wrong timing/button never start the throw; plain Light stays normal.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 160, 'p1', 8);
  await page.keyboard.down('KeyL');
  await keyboardSideThrow(page, 'p1');
  await page.keyboard.up('KeyL');
  for (let i = 0; i < 16; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditSideThrow');
    await page.clock.runFor(16);
  }
  await actionClears(page, 'player');
  await page.clock.runFor(400);
  // Stale Forward → Back window (beyond command window) followed by Light never starts Side Throw.
  await page.clock.runFor(450);
  await page.keyboard.down('KeyD'); await page.clock.runFor(36); await page.keyboard.up('KeyD'); await page.clock.runFor(450);
  await page.keyboard.down('KeyA'); await page.clock.runFor(30);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(28); await page.keyboard.up('KeyJ'); await page.keyboard.up('KeyA');
  for (let i = 0; i < 12; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditSideThrow');
    await page.clock.runFor(16);
  }
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  // Left+Right invalid diagonal refuses too.
  await page.keyboard.down('KeyD'); await page.keyboard.down('KeyA');
  await page.clock.runFor(30);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(28); await page.keyboard.up('KeyJ');
  await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
  for (let i = 0; i < 12; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditSideThrow');
    await page.clock.runFor(16);
  }
  await actionClears(page, 'player');
  await page.clock.runFor(350);
  // Plain neutral Light still starts banditNearStraight, never Side Throw.
  await page.keyboard.down('KeyJ'); await page.clock.runFor(28); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  await page.screenshot({ path: path.join(shots(), 'side-throw-versus-denied-input-clean-straight-game-camera-1366x768-ru.png') });

  // 3) Left wall: fair side swap does not fit; bounded same-side knockdown keeps original facing.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await page.keyboard.down('KeyA');
  await page.clock.runFor(900);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(150);
  await positionAtGap(page, 160, 'p2', 8);
  const leftFacing = await attr(page, 'player-facing');
  expect(leftFacing).toBe('1');
  expect(await num(page, 'player-x')).toBeLessThan(320);
  const hpLeft0 = await hpNow(page, 'worker');
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  await shotWhen(page, 'side-throw-versus-left-wall-same-side-turn-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.35 && t < 0.45;
  });
  expect(await attr(page, 'side-throw-swap'), 'left wall refuses a fair side swap').toBe('false');
  const leftLanding = Number(await attr(page, 'side-throw-landing'));
  expect(leftLanding).toBeGreaterThanOrEqual(350);
  expect(leftLanding).toBeLessThanOrEqual(1250);
  await actionClears(page, 'player');
  await waitWake(page, 'worker');
  expect(hpLeft0 - await hpNow(page, 'worker'), 'left wall throw still deals one -16 hit').toBe(16);
  expect(await attr(page, 'player-facing'), 'left wall same-side throw keeps original facing').toBe('1');
  expect(await num(page, 'worker-x')).toBeGreaterThan(await num(page, 'player-x'));
  expect(await num(page, 'worker-x')).toBeCloseTo(leftLanding, 0);
  await page.screenshot({ path: path.join(shots(), 'side-throw-versus-left-wall-same-side-landed-game-camera-1366x768-ru.png') });

  // 4) Right wall: P2 Bandit facing left cannot fit a fair swap behind; bounded same-side landing in front.
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(1000);
  await page.keyboard.up('ArrowRight');
  await page.clock.runFor(150);
  await positionAtGap(page, 160, 'p1', 8);
  expect(await attr(page, 'worker-facing')).toBe('-1');
  expect(await num(page, 'worker-x')).toBeGreaterThan(1280);
  const hpRight0 = await hpNow(page, 'player');
  await keyboardSideThrow(page, 'p2');
  await actionBecomes(page, 'worker', 'banditSideThrow');
  await shotWhen(page, 'side-throw-versus-right-wall-same-side-turn-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'worker-action-time'));
    return (await attr(page, 'side-throw')) === 'worker>player' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.35 && t < 0.45;
  });
  expect(await attr(page, 'side-throw-swap'), 'right wall refuses a fair side swap').toBe('false');
  const rightLanding = Number(await attr(page, 'side-throw-landing'));
  expect(rightLanding).toBeGreaterThanOrEqual(350);
  expect(rightLanding).toBeLessThanOrEqual(1250);
  await actionClears(page, 'worker');
  await waitWake(page, 'player');
  expect(hpRight0 - await hpNow(page, 'player'), 'right wall throw still deals one -16 hit').toBe(16);
  expect(await attr(page, 'worker-facing'), 'right wall same-side throw keeps original facing').toBe('-1');
  expect(await num(page, 'player-x')).toBeLessThan(await num(page, 'worker-x'));
  expect(await num(page, 'player-x')).toBeCloseTo(rightLanding, 0);
  await page.screenshot({ path: path.join(shots(), 'side-throw-versus-right-wall-same-side-landed-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('pause freezes live hold, retry clears it, and training moment save/load restores the attached hold and exact release (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pause and moment browser evidence on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // Pause while the victim is held.
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await positionAtGap(page, 160, 'p1', 8);
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  for (let i = 0; i < 200 && !((await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && Number(await attr(page, 'player-action-time')) >= 0.28); i++) await page.clock.runFor(8);
  expect(await attr(page, 'side-throw')).toBe('player>worker');
  const frozenAttrs = {
    sideThrow: await attr(page, 'side-throw'), released: await attr(page, 'side-throw-released'),
    workerX: await attr(page, 'worker-x'), workerY: await attr(page, 'worker-y'),
    time: await attr(page, 'player-action-time'), hp: await hpNow(page, 'worker'),
  };
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.clock.runFor(600);
  expect(await attr(page, 'side-throw')).toBe(frozenAttrs.sideThrow);
  expect(await attr(page, 'side-throw-released')).toBe(frozenAttrs.released);
  expect(await attr(page, 'worker-x')).toBe(frozenAttrs.workerX);
  expect(await attr(page, 'worker-y')).toBe(frozenAttrs.workerY);
  expect(await attr(page, 'player-action-time')).toBe(frozenAttrs.time);
  expect(await hpNow(page, 'worker')).toBe(frozenAttrs.hp);
  await page.screenshot({ path: path.join(shots(), 'side-throw-pause-mid-hold-game-camera-1366x768-ru.png') });
  await page.keyboard.press('Escape');
  await waitPhase(page, 'fighting');
  await actionClears(page, 'player');
  await waitWake(page, 'worker');
  expect(frozenAttrs.hp - await hpNow(page, 'worker'), 'release lands once after resumed hold').toBe(16);
  expect(await num(page, 'worker-x')).toBeLessThan(await num(page, 'player-x'));

  // Retry via pause menu mid-hold resets action and live hold cleanly.
  await page.clock.runFor(350);
  await positionAtGap(page, 160, 'p1', 8);
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  for (let i = 0; i < 120 && (await attr(page, 'side-throw')) === ''; i++) await page.clock.runFor(8);
  expect(await attr(page, 'side-throw')).toBe('player>worker');
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.locator('#pause-restart').click();
  await waitPhase(page, 'fighting');
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'worker-action')).toBe('');
  expect(await attr(page, 'side-throw')).toBe('');
  expect(await attr(page, 'transfer')).toBe('');
  expect(await hpNow(page, 'worker')).toBe(200);
  await page.screenshot({ path: path.join(shots(), 'side-throw-retry-clean-game-camera-1366x768-ru.png') });

  // Training moment saved during the attached hold restores that exact hold and completes the same release once.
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
  await positionAtGap(page, 160, 'p1', 8);
  const panel = page.locator('#training-panel');
  if (!(await panel.evaluate(el => (el as HTMLDetailsElement).open))) await page.locator('#training-panel summary').click();
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  for (let i = 0; i < 200 && !((await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && Number(await attr(page, 'player-action-time')) >= 0.36); i++) await page.clock.runFor(8);
  expect(await attr(page, 'side-throw')).toBe('player>worker');
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const saved = {
    sideThrow: await attr(page, 'side-throw'), released: await attr(page, 'side-throw-released'),
    workerX: await attr(page, 'worker-x'), workerY: await attr(page, 'worker-y'),
    time: await attr(page, 'player-action-time'), hp: await hpNow(page, 'worker'),
  };
  expect(saved.hp, 'hold moment is saved before release damage').toBe(200);
  await page.locator('#training-save').click();
  await expect(page.locator('#training-load')).toBeEnabled();
  await page.locator('#training-freeze').click();
  await page.clock.runFor(1500);
  expect(await attr(page, 'side-throw')).toBe('');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'live release after save deals -16').toBe(184);
  await page.locator('#training-load').click();
  await page.clock.runFor(40);
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  expect(await attr(page, 'side-throw')).toBe(saved.sideThrow);
  expect(await attr(page, 'side-throw-released')).toBe(saved.released);
  expect(await attr(page, 'worker-x')).toBe(saved.workerX);
  expect(await attr(page, 'worker-y')).toBe(saved.workerY);
  expect(await attr(page, 'player-action-time')).toBe(saved.time);
  expect(await hpNow(page, 'worker'), 'restored hold is before the single release hit').toBe(200);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.clock.runFor(20);
  await page.screenshot({ path: path.join(shots(), 'side-throw-training-restored-hold.png') });
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'false');
  await actionClears(page, 'player');
  await waitWake(page, 'worker');
  expect(await hpNow(page, 'worker'), 'restored hold releases exactly one -16 hit').toBe(184);
  expect(await num(page, 'worker-x'), 'restored hold lands the victim on the opposite side').toBeLessThan(await num(page, 'player-x'));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.clock.runFor(20);
  await page.screenshot({ path: path.join(shots(), 'side-throw-training-restored-landed-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Side Throw, mark hit/whiff only, and RU/EN HUD names the move (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer, guide and locale checks on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });

  // RU pause guide row and HUD callout.
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await positionAtGap(page, 160, 'p1', 8);
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  await expect(page.locator('#player-technique')).toContainText('НА ДРУГУЮ СТОРОНУ');
  await shotWhen(page, 'side-throw-hud-hold-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.22 && t < 0.35;
  });
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.locator('#pause-guide').click();
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = page.locator('#guide-list .guide-item').filter({ hasText: 'На другую сторону' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('J');
  await row.click();
  await expect(page.locator('#guide-name')).toHaveText('На другую сторону');
  await page.screenshot({ path: path.join(shots(), 'side-throw-pause-guide-ru-1366x768.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('#guide-card')).toBeHidden();
  await page.keyboard.press('Escape');
  await waitPhase(page, 'fighting');

  // Viewer: hit and whiff only, both facings, real model outcomes.
  await page.clock.resume();
  const frame = page.locator('#viewer-canvas');
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=bandit&id=banditSideThrow&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `bandit:banditSideThrow:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      const fit = page.locator('#viewer-fit');
      if (await fit.isVisible()) await fit.click();
      if (outcome === 'hit') {
        await scrub(Math.round(0.27 * 120));
        await expect(frame).toHaveAttribute('data-sprite', 'banditSideThrow-1');
        await page.screenshot({ path: path.join(shots(), `side-throw-viewer-hit-hold-side-${side}-1366x768-ru.png`) });
        await scrub(Math.round(0.4 * 120));
        await expect(frame).toHaveAttribute('data-sprite', 'banditSideThrow-2');
        await page.screenshot({ path: path.join(shots(), `side-throw-viewer-hit-turn-side-${side}-1366x768-ru.png`) });
      } else {
        await scrub(Math.round(0.75 * 120));
        await expect(frame).toHaveAttribute('data-sprite', 'banditSideThrow-4');
        await page.screenshot({ path: path.join(shots(), `side-throw-viewer-whiff-recovery-side-${side}-1366x768-ru.png`) });
      }
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 16 damage`).toBe(maxHp - 16);
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} deals zero`).toBe(maxHp);
    }
  }
  const outcomes = await page.locator('#viewer-outcome option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(outcomes).toEqual(['hit', 'whiff']);
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('banditSideThrow');

  // English HUD callout and guide row.
  const en = await page.context().newPage();
  en.on('pageerror', error => errors.push(error.message));
  await en.setViewportSize({ width: 1366, height: 768 });
  await settings(en, { locale: 'en' });
  await en.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await en.goto(`${origin}/fight.html`);
  await expect(en.locator('#start')).toHaveText('START THE FIGHT →', { timeout: 20_000 });
  await en.locator('#lineup-p1').selectOption('bandit');
  await en.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(en)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await en.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await en.locator('#start').click();
  await waitPhase(en, 'fighting');
  await en.locator('#arena').focus();
  await positionAtGap(en, 160, 'p1', 8);
  await keyboardSideThrow(en, 'p1');
  await actionBecomes(en, 'player', 'banditSideThrow');
  await expect(en.locator('#player-technique')).toContainText('SIDE THROW');
  await shotWhen(en, 'side-throw-hud-turn-game-camera-1366x768-en.png', async () => {
    const t = Number(await attr(en, 'player-action-time'));
    return (await attr(en, 'side-throw')) === 'player>worker' && t >= 0.35 && t < 0.45;
  });
  await en.keyboard.press('Escape');
  await expect(en.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await en.locator('#pause-guide').click();
  await en.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const enRow = en.locator('#guide-list .guide-item').filter({ hasText: 'Side Throw' });
  await expect(enRow).toHaveCount(1);
  await expect(enRow).toContainText('J');
  await enRow.click();
  await expect(en.locator('#guide-name')).toHaveText('Side Throw');
  await en.screenshot({ path: path.join(shots(), 'side-throw-pause-guide-en-1366x768.png') });
  await en.close();
  expect(errors).toEqual([]);
});

test('Side Throw stays framed across required viewports, live orientation change, 200% zoom equivalent and 200% guide text (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on desktop');
  test.setTimeout(420_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });

  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [index, [width, height]] of sizes.entries()) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(100);
    if (index > 0) await restartStandClean(page);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await positionAtGap(page, 160, 'p1', 8);
    await keyboardSideThrow(page, 'p1');
    await actionBecomes(page, 'player', 'banditSideThrow');
    await shotWhen(page, `side-throw-viewport-${width}x${height}-hold-game-camera-ru.png`, async () => {
      const t = Number(await attr(page, 'player-action-time'));
      return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.22 && t < 0.35;
    });
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena box exists`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(120);
    expect(box!.height).toBeGreaterThan(80);
    expect(box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.height).toBeLessThanOrEqual(height + 1);
  }

  // Orientation change on the already-open screen while the victim is held.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(80);
  await restartStandClean(page);
  await positionAtGap(page, 160, 'p1', 8);
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  for (let i = 0; i < 120 && !((await attr(page, 'side-throw')) === 'player>worker' && Number(await attr(page, 'player-action-time')) >= 0.25); i++) await page.clock.runFor(8);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.screenshot({ path: path.join(shots(), 'side-throw-orientation-portrait-to-landscape-844x390-ru.png') });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // 200% browser zoom equivalent (1366x768 at 200% = 683x384 CSS).
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(100);
  await restartStandClean(page);
  await positionAtGap(page, 160, 'p1', 8);
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  await shotWhen(page, 'side-throw-viewport-683x384-200pct-zoom-hold-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.22 && t < 0.35;
  });
  const zoomBox = await arena(page).boundingBox();
  expect(zoomBox!.width).toBeLessThanOrEqual(684);
  expect(zoomBox!.height).toBeLessThanOrEqual(385);

  // Guide usability at 390x844 with >= 16px instructions and real 200% text scaling.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(100);
  await restartStandClean(page);
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = page.locator('#guide-list .guide-item').filter({ hasText: 'На другую сторону' });
  await row.click();
  await expect(page.locator('#guide-name')).toHaveText('На другую сторону');
  const fontSize = await page.locator('#guide-use').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize, 'guide instruction font >= 16px on phone').toBeGreaterThanOrEqual(16);
  const useHBefore = await page.locator('#guide-use').evaluate(el => el.getBoundingClientRect().height);
  await page.evaluate(() => { (document.body.style as CSSStyleDeclaration).zoom = '200%'; });
  await page.clock.runFor(60);
  await expect(page.locator('#guide-name')).toHaveText('На другую сторону');
  const zoomGeom = await page.evaluate(() => {
    const u = document.querySelector('#guide-use')!.getBoundingClientRect();
    const c = document.querySelector('#guide-card')!.getBoundingClientRect();
    const back = document.querySelector('#guide-back')!.getBoundingClientRect();
    return { useH: u.height, cardX: c.x, cardRight: c.right, backBottom: back.bottom, innerW: window.innerWidth, innerH: window.innerHeight };
  });
  expect(zoomGeom.useH, '200% zoom reflows instruction text taller').toBeGreaterThan(useHBefore * 1.5);
  expect(zoomGeom.cardX).toBeGreaterThanOrEqual(0);
  expect(zoomGeom.cardRight, 'guide card fits 390px viewport at 200% zoom').toBeLessThanOrEqual(zoomGeom.innerW + 1);
  expect(zoomGeom.backBottom, 'guide back button stays reachable at 200% zoom').toBeLessThanOrEqual(zoomGeom.innerH);
  await page.screenshot({ path: path.join(shots(), 'side-throw-guide-200pct-text-390x844-ru.png') });
  await page.evaluate(() => { (document.body.style as CSSStyleDeclaration).zoom = ''; });
  await page.keyboard.press('Escape');
  await expect(page.locator('#guide-card')).toBeHidden();
  await page.keyboard.press('Escape');
  await waitPhase(page, 'fighting');
  expect(errors).toEqual([]);
});

test('emulated gamepad relative Forward → Back + Light starts Side Throw at game camera (#1124)', async ({ page }, info) => {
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
  await positionAtGap(page, 160, 'p1', 8);
  const hp0 = await hpNow(page, 'worker');

  // D-pad Right (15) relative Forward, then D-pad Left (14) Back + Light (button 0, default pad profile).
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(40);
  await padButton(14, true); await page.clock.runFor(30);
  await padButton(0, true); await page.clock.runFor(30); await padButton(0, false);
  await page.clock.runFor(20); await padButton(14, false);
  await actionBecomes(page, 'player', 'banditSideThrow');
  await shotWhen(page, 'side-throw-pad-hold-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.22 && t < 0.35;
  });
  await actionClears(page, 'player');
  await waitWake(page, 'worker');
  expect(hp0 - await hpNow(page, 'worker'), 'pad chord lands one -16 hit with swap').toBe(16);
  expect(await num(page, 'worker-x')).toBeLessThan(await num(page, 'player-x'));
  expect(errors).toEqual([]);
});

test('named CPU Bandit on non-training stand and Versus CPU P2 seat starts Side Throw at game camera with readable response window (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'named CPU browser witnesses on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });

  // 1) Non-training stand: CPU P2 Bandit catches a low-guarding close Boxer, deals one -16 and opens a response window.
  await loadStand(page, { p1: 'boxer', p2: 'bandit' }, { seed: 6 });
  let startedStand = false;
  for (let attempt = 0; attempt < 3 && !startedStand; attempt++) {
    if (attempt > 0) await restartStandClean(page);
    startedStand = await induceCpuSideThrow(page);
  }
  expect(startedStand, 'named CPU Bandit on stand starts Side Throw from close low guard').toBe(true);
  await page.keyboard.down('KeyS'); await page.keyboard.down('KeyL');
  await shotWhen(page, 'side-throw-cpu-stand-low-guard-caught-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'worker-action-time'));
    return (await attr(page, 'worker-action')) === 'banditSideThrow' && (await attr(page, 'side-throw')) === 'worker>player' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.22;
  });
  const hpCpuTarget0 = await hpNow(page, 'player');
  for (let i = 0; i < 180 && (await attr(page, 'worker-action')) === 'banditSideThrow'; i++) await page.clock.runFor(6);
  expect(hpCpuTarget0 - await hpNow(page, 'player'), 'CPU Side Throw release deals one -16 to guarding Boxer').toBe(16);
  const response = Number(await attr(page, 'worker-side-throw-response'));
  expect(response, `post-throw readable response window remains on CPU (${response}s)`).toBeGreaterThan(0.5);
  await page.keyboard.up('KeyS'); await page.keyboard.up('KeyL');
  await page.screenshot({ path: path.join(shots(), 'side-throw-cpu-stand-hit-landed-game-camera-1366x768-ru.png') });

  // 2) Public Versus CPU P2 seat (`data-p2-controller="ai"`).
  let versusStarted = false;
  for (let attempt = 0; attempt < 3 && !versusStarted; attempt++) {
    await openVersusCpuP2(page, { seed: 6 });
    versusStarted = await induceCpuSideThrow(page);
  }
  expect(versusStarted, 'Versus CPU P2 named Bandit starts Side Throw at game camera').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await shotWhen(page, 'side-throw-versus-cpu-p2-start-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'worker-action-time'));
    return (await attr(page, 'worker-action')) === 'banditSideThrow' && t >= 0.22;
  });
  expect(errors).toEqual([]);
});

test('human Free Practice and active Free Practice CPU run Side Throw on practice host (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Free Practice browser host checks on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await fixedSeed(page, 6);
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

  // Human Free Practice Bandit: real keyboard chord starts Side Throw and lands one -16 on idle dummy.
  await applySetup('bandit', 'boxer', 'idle');
  await arena(page).focus();
  await positionAtGap(page, 160, 'p1', 8);
  const hpDummy0 = await hpNow(page, 'worker');
  await keyboardSideThrow(page, 'p1');
  await actionBecomes(page, 'player', 'banditSideThrow');
  for (let i = 0; i < 200 && !((await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && Number(await attr(page, 'player-action-time')) >= 0.22); i++) await page.clock.runFor(8);
  expect(await attr(page, 'side-throw')).toBe('player>worker');
  expect(await attr(page, 'side-throw-released')).toBe('false');
  await page.screenshot({ path: path.join(shots(), 'side-throw-free-practice-human-hold.png') });
  for (let i = 0; i < 200 && (await attr(page, 'side-throw-released')) !== 'true'; i++) await page.clock.runFor(8);
  expect(await attr(page, 'side-throw-released')).toBe('true');
  expect(await hpNow(page, 'worker'), 'human Free Practice Side Throw release deals -16').toBe(hpDummy0 - 16);
  await page.screenshot({ path: path.join(shots(), 'side-throw-free-practice-human-release.png') });

  // Active Free Practice CPU (`mode: 'cpu'`) runs named Bandit policy on practice host.
  await applySetup('boxer', 'bandit', 'cpu');
  await arena(page).focus();
  let cpuStarted = false;
  for (let attempt = 0; attempt < 3 && !cpuStarted; attempt++) cpuStarted = await induceCpuSideThrow(page);
  expect(cpuStarted, 'active Free Practice CPU Bandit starts Side Throw on practice host').toBe(true);
  await page.clock.runFor(260);
  await page.screenshot({ path: path.join(shots(), 'side-throw-free-practice-cpu-active.png') });
  expect(errors).toEqual([]);
});

test('real Story finale host runs named CPU Side Throw at mfc-manager-office and preserves win → epilogue (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(({ p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'bandit' }));
  }, { p1: P1_KEYS, p2: P2_KEYS });
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });

  let storyStarted = false;
  for (let attempt = 0; attempt < 4 && !storyStarted; attempt++) {
    await openStoryFinale(page, { seed: 6 });
    storyStarted = await induceCpuSideThrow(page);
  }
  expect(storyStarted, 'Story finale named Bandit policy started Side Throw at mfc-manager-office').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await shotWhen(page, 'side-throw-story-cpu-hold-mfc-manager-office-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'worker-action-time'));
    return (await attr(page, 'worker-action')) === 'banditSideThrow' && (await attr(page, 'side-throw')) === 'worker>player' && t >= 0.22;
  });
  await shotWhen(page, 'side-throw-story-cpu-later-mfc-manager-office-game-camera-1366x768-ru.png', async () => {
    const act = await attr(page, 'worker-action'), tr = await attr(page, 'transfer');
    return (act === 'banditSideThrow' && Number(await attr(page, 'worker-action-time')) > 0.5) || tr !== '';
  });
  await actionClears(page, 'worker');
  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'side-throw-story-win-1366x768-ru.png') });
  await page.locator('#fight-continue').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'epilogue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  await page.screenshot({ path: path.join(shots(), 'side-throw-story-epilogue-1366x768-ru.png') });
  expect(duration('epilogue')).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('touch panel on mobile runs Forward → Back + Light as real fingers at game camera and after rotation (#1124)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(300_000);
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
  const checkTarget = async (inputName: string) => {
    const loc = control(inputName);
    await loc.scrollIntoViewIfNeeded();
    const target = await loc.boundingBox();
    expect(target, `${inputName} touch control has a box`).not.toBeNull();
    expect(target!.width, `${inputName} touch width >= 44 px`).toBeGreaterThanOrEqual(44);
    expect(target!.height, `${inputName} touch height >= 44 px`).toBeGreaterThanOrEqual(44);
    const vw = page.viewportSize()!;
    expect(target!.x >= 0 && target!.x + target!.width <= vw.width + 1, `${inputName} inside viewport width`).toBe(true);
    expect(target!.y >= 0 && target!.y + target!.height <= vw.height + 1, `${inputName} inside viewport height`).toBe(true);
  };
  const touchChord = async (label: string) => {
    await page.clock.runFor(120);
    const facing = Number(await arena(page).getAttribute('data-player-facing') || '1');
    const forwardDir = facing === 1 ? 'right' : 'left';
    const backDir = facing === 1 ? 'left' : 'right';
    await checkTarget(forwardDir);
    await checkTarget(backDir);
    await checkTarget('light');
    await control(forwardDir).tap();
    await page.clock.runFor(45);
    await control(backDir).tap();
    await page.clock.runFor(35);
    await control('light').tap();
    await actionBecomes(page, 'player', 'banditSideThrow');
    await shotWhen(page, label, async () => {
      const t = Number(await attr(page, 'player-action-time'));
      return (await attr(page, 'side-throw')) === 'player>worker' && (await attr(page, 'side-throw-released')) === 'false' && t >= 0.22 && t < 0.35;
    });
    await actionClears(page, 'player');
    await waitWake(page, 'worker');
  };

  await page.clock.runFor(300);
  await positionAtGap(page, 160, 'p1', 8);
  await touchChord('side-throw-touch-360x800-hold-ru.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await positionAtGap(page, 160, 'p1', 8);
  await touchChord('side-throw-touch-390x844-hold-ru.png');

  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await positionAtGap(page, 160, 'p1', 8);
  await touchChord('side-throw-touch-844x390-landscape-hold-ru.png');
  expect(errors).toEqual([]);
});
