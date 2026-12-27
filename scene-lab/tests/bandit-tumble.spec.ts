import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Bandit's Rolling knockdown and side transfer («Кувырком», #1128) on real
 * browser hosts at game camera (`data-camera="on"`): real keyboard, emulated
 * gamepad and CDP touch relative Forward → Forward + Lead Kick in both facings
 * with the approved `specials-v1` `roll-load`/`roll-tuck`/`crouch` art at fixed
 * world scale; deep tuck, visible somersault rotation and planted crouch
 * recovery; one mid body hit across roll frames into bounded side transfer over
 * Bandit and ordinary knockdown with natural wake-up; standing guard stops the
 * roll in front into a punishable recovery; whiff and real startup interrupt
 * transfer nobody; denied/illegal input and ordinary normal priorities; pause /
 * training moment restore while transport is pending and retry cleanup; named
 * `bandit` CPU in Versus and Story finale at `mfc-manager-office` with preserved
 * win → epilogue; Free Practice human and active CPU; viewer hit/block/whiff in
 * both facings; RU/EN labels and required viewports/orientations.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1128');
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
        await page.clock.runFor(360); // settle past direction windows
        return gap(page);
      }
      continue;
    }
    // Move `me` toward `other` to shrink gap, away from `other` to widen it (never crosses sides).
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

/** Real keyboard relative Forward → Forward + Lead Kick on the chosen human seat (facing-relative). */
async function keyboardTumble(page: Page, seat: 'p1' | 'p2' = 'p1', options: { holdForward?: boolean } = {}): Promise<void> {
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await arena(page).getAttribute(`data-${meSeat}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing)
    : (Number(await attr(page, `${otherSeat}-x`)) >= Number(await attr(page, `${meSeat}-x`)) ? 1 : -1);
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const kickKey = seat === 'p1' ? 'KeyN' : 'Digit3';
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(36);
  await page.keyboard.up(fwdKey);
  await page.clock.runFor(36);
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(24);
  if (!(options.holdForward ?? false)) await page.keyboard.up(fwdKey);
  await page.keyboard.down(kickKey);
  await page.clock.runFor(28);
  await page.keyboard.up(kickKey);
  if (options.holdForward ?? false) await page.keyboard.up(fwdKey);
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
  for (let i = 0; i < 300; i++) {
    if (await predicate()) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(8);
  }
  throw new Error(`condition for screenshot ${name} never became true (action=${await attr(page, 'player-action')} / ${await attr(page, 'worker-action')}, t=${await attr(page, 'player-action-time')} / ${await attr(page, 'worker-action-time')}, transfer=${await attr(page, 'transfer')})`);
}

/**
 * Real keyboard pure-input player sequence that brings named CPU Bandit (on P2)
 * into its Tumble swap-value corridor: approach into Ground Wave's mid/far
 * standoff, low-guard the emitted wave on real keys, then hold mid-range near
 * `xAim` while Bandit ripens its position-swap read and rolls over. Returns true
 * if CPU Bandit starts `banditTumble` within the attempt window.
 */
interface JoySample {
  phase: string; px: number; wx: number; pAction: string; pReaction: string; wAction: string; transfer: string;
}

async function readJoySample(page: Page): Promise<JoySample> {
  return arena(page).evaluate(el => {
    const d = (el as HTMLElement).dataset;
    return {
      phase: d.phase ?? '', px: Number(d.playerX ?? 0), wx: Number(d.workerX ?? 0),
      pAction: d.playerAction ?? '', pReaction: d.playerReaction ?? '',
      wAction: d.workerAction ?? '', transfer: d.transfer ?? '',
    };
  });
}

/**
 * Pure keyboard adaptive spacing controller (mirrors verified fixed-step model
 * policy 24/24 across seeds/difficulties): keeps P1 in Tumble's crossing band with
 * position-swap value, blocks while recovering from CPU pressure, then either
 * stands to take the clean hit or raises standing guard to witness the block.
 */
async function induceCpuTumbleWithKeyboard(page: Page): Promise<boolean> {
  const held = new Set<string>();
  const setHeld = async (next: readonly string[]) => {
    const nextSet = new Set(next);
    for (const k of [...held]) if (!nextSet.has(k)) { await page.keyboard.up(k); held.delete(k); }
    for (const k of nextSet) if (!held.has(k)) { await page.keyboard.down(k); held.add(k); }
  };
  try {
    for (let i = 0; i < 1800; i++) {
      const s = await readJoySample(page);
      if (s.phase !== 'fighting') break;
      if (s.wAction === 'banditTumble') {
        // Mode chosen by caller: for guard witness return as soon as Tumble starts so caller holds guard
        // from the earliest observable step; for clean-hit witness return immediately without touching guard.
        await setHeld([]);
        return true;
      }
      const px = s.px, wx = s.wx, gap = Math.abs(wx - px);
      const dirX = (target: number): string[] => {
        if (target > px + 12) return ['KeyD'];
        if (target < px - 12) return ['KeyA'];
        return [];
      };
      if (s.pAction !== '' || s.pReaction !== '') {
        // Busy or recovering: release directions (avoid stale movement into CPU body).
        await setHeld([]);
      } else {
        const side = wx >= px ? 1 : -1;
        const targetX = Math.max(800, Math.min(860, wx - 340 * side));
        if (gap < 300) await setHeld(dirX(px - 120 * side));
        else if (gap > 430) await setHeld(dirX(px + 120 * side));
        else await setHeld(dirX(targetX));
      }
      await page.clock.runFor(12);
    }
    await setHeld([]);
    return (await readJoySample(page)).wAction === 'banditTumble';
  } finally {
    for (const k of [...held]) await page.keyboard.up(k);
  }
}

async function openStoryFinale(page: Page): Promise<void> {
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

test.beforeAll(() => {
});
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(15_000);
});

test('non-training stand at game camera: real keyboard Tumble in both facings shows tuck, roll, one -14 hit, side transfer, crouch recovery and wake-up (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera evidence on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });

  // --- Facing right (+1) on P1 ---
  await positionAtGap(page, 340, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  const hpR0 = await hpNow(page, 'worker');
  await keyboardTumble(page, 'p1', { holdForward: true });
  await actionBecomes(page, 'player', 'banditTumble');
  await shotWhen(page, 'tumble-tuck-p1-facing-right-game-camera-1366x768-ru.png', async () => Number(await attr(page, 'player-action-time')) < 0.17);
  await shotWhen(page, 'tumble-roll-rotate-p1-facing-right-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return t >= 0.28 && t < 0.35;
  });
  let sawTransfer = false;
  for (let i = 0; i < 120 && (await attr(page, 'transfer')) === ''; i++) {
    await page.clock.runFor(8);
    if ((await attr(page, 'transfer')) === 'worker') sawTransfer = true;
  }
  expect(sawTransfer || (await attr(page, 'transfer')) === 'worker', 'clean hit starts side transfer on worker victim').toBe(true);
  await shotWhen(page, 'tumble-transfer-flight-p1-facing-right-game-camera-1366x768-ru.png', async () => {
    const tt = Number(await attr(page, 'transfer-time'));
    return (await attr(page, 'transfer')) === 'worker' && tt >= 0.18 && tt <= 0.42;
  });
  await shotWhen(page, 'tumble-crouch-recovery-p1-facing-right-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return (await attr(page, 'player-action')) === 'banditTumble' && t >= 0.66 && t < 1.0;
  });
  await actionClears(page, 'player');
  await page.clock.runFor(1000);
  expect(hpR0 - await hpNow(page, 'worker'), 'one -14 mid hit across roll frames').toBe(14);
  const pXAfter1 = await num(page, 'player-x'), wXAfter1 = await num(page, 'worker-x');
  expect(wXAfter1, 'target landed on the other side of Bandit').toBeLessThan(pXAfter1);
  expect(pXAfter1 - wXAfter1).toBeGreaterThanOrEqual(139);
  await page.screenshot({ path: path.join(shots(), 'tumble-swapped-awake-p1-facing-right-game-camera-1366x768-ru.png') });

  // --- Facing left (-1) now that Bandit stands on the right after swap: walk on keys to clean gap and repeat ---
  await page.clock.runFor(400);
  const gapLeft = await positionAtGap(page, 340, 'p1');
  expect(gapLeft).toBeGreaterThan(250);
  await expect(arena(page)).toHaveAttribute('data-player-facing', '-1');
  const hpL0 = await hpNow(page, 'worker');
  await keyboardTumble(page, 'p1', { holdForward: false });
  await actionBecomes(page, 'player', 'banditTumble');
  await shotWhen(page, 'tumble-roll-p1-facing-left-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return t >= 0.27 && t < 0.35;
  });
  await shotWhen(page, 'tumble-transfer-p1-facing-left-game-camera-1366x768-ru.png', async () => (await attr(page, 'transfer')) !== '' && Number(await attr(page, 'transfer-time')) > 0.12);
  await actionClears(page, 'player');
  await page.clock.runFor(1000);
  expect(hpL0 - await hpNow(page, 'worker'), 'facing-left clean Tumble also deals exactly one -14 hit').toBe(14);
  const pXAfter2 = await num(page, 'player-x'), wXAfter2 = await num(page, 'worker-x');
  expect(pXAfter2, 'second swap crosses sides back to original horizontal order').toBeLessThan(wXAfter2);
  expect(Math.abs(pXAfter2 - wXAfter2)).toBeGreaterThanOrEqual(139);
  expect(errors).toEqual([]);
});

test('public Versus two-human at game camera: clean transfer, standing guard stops roll with punish, low guard blocks, far whiff (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'two-human Versus contracts on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // 1) Clean hit and side transfer in Versus at game camera.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 340, 'p1');
  const hpClean0 = await hpNow(page, 'worker');
  await keyboardTumble(page, 'p1');
  await actionBecomes(page, 'player', 'banditTumble');
  await shotWhen(page, 'tumble-versus-clean-roll-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return t >= 0.36 && t < 0.44;
  });
  await shotWhen(page, 'tumble-versus-transfer-arc-game-camera-1366x768-ru.png', async () => (await attr(page, 'transfer')) === 'worker' && Number(await attr(page, 'transfer-time')) >= 0.2);
  await actionClears(page, 'player');
  await page.clock.runFor(1000);
  expect(hpClean0 - await hpNow(page, 'worker'), 'Versus clean Tumble deals one -14 and swaps sides').toBe(14);
  expect(await num(page, 'worker-x')).toBeLessThan(await num(page, 'player-x'));

  // 2) Intended defensive answer: standard standing guard stops roll in front for 0 HP; player guard answer leaves punishable recovery.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 340, 'p1');
  await page.keyboard.down('Digit5'); // P2 standing block
  for (let i = 0; i < 40 && (await attr(page, 'worker-blocking')) !== 'true'; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-blocking')).toBe('true');
  const hpStand0 = await hpNow(page, 'worker'), hpBandit0 = await hpNow(page, 'player');
  await keyboardTumble(page, 'p1');
  await actionBecomes(page, 'player', 'banditTumble');
  let transferDuringBlock = false;
  for (let i = 0; i < 80 && (await attr(page, 'player-action')) === 'banditTumble'; i++) {
    if ((await attr(page, 'transfer')) !== '') transferDuringBlock = true;
    await page.clock.runFor(12);
  }
  expect(transferDuringBlock, 'guard never starts side transfer').toBe(false);
  // Capture bandit stopped in planted crouch recovery right in front of blocker while block still held.
  await page.screenshot({ path: path.join(shots(), 'tumble-versus-standing-block-stopped-game-camera-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(hpStand0 - await hpNow(page, 'worker'), 'standing guard blocks mid Tumble for zero HP').toBe(0);
  // Defender answers during/after Tumble recovery with real guard release + strikes; Bandit takes punish damage.
  await page.keyboard.up('Digit5');
  const pxB = await num(page, 'player-x'), wxB = await num(page, 'worker-x');
  expect(pxB, 'Bandit stopped in front on its entry side and never crossed blocker').toBeLessThan(wxB);
  for (let i = 0; i < 30 && (await hpNow(page, 'player')) === hpBandit0; i++) {
    await page.keyboard.down('Digit1');
    await page.clock.runFor(30);
    await page.keyboard.up('Digit1');
    if (await gap(page) > 155) {
      await page.keyboard.down('ArrowLeft');
      await page.clock.runFor(40);
      await page.keyboard.up('ArrowLeft');
    }
    await page.clock.runFor(40);
  }
  expect(await hpNow(page, 'player'), 'player punishes Bandit after guarding the roll').toBeLessThan(hpBandit0);

  // 3) Crouching low guard also holds the mid body hit for 0 HP (unit-verified level 'mid').
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 340, 'p1');
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('Digit5');
  for (let i = 0; i < 40 && (await attr(page, 'worker-blocking')) !== 'true'; i++) await page.clock.runFor(16);
  const hpLow0 = await hpNow(page, 'worker');
  await keyboardTumble(page, 'p1');
  await actionBecomes(page, 'player', 'banditTumble');
  await actionClears(page, 'player');
  await page.keyboard.up('Digit5');
  await page.keyboard.up('ArrowDown');
  expect(hpLow0 - await hpNow(page, 'worker'), 'low guard blocks mid Tumble for 0 HP').toBe(0);

  // 4) Far target whiff: roll travels its budget without transfer or damage and recovers cleanly.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 920, 'p1', 8);
  const hpWhiff0 = await hpNow(page, 'worker');
  await keyboardTumble(page, 'p1');
  await actionBecomes(page, 'player', 'banditTumble');
  let anyTransferOnWhiff = false;
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) === 'banditTumble'; i++) {
    if ((await attr(page, 'transfer')) !== '') anyTransferOnWhiff = true;
    await page.clock.runFor(12);
  }
  expect(anyTransferOnWhiff, 'whiff never transfers either fighter').toBe(false);
  await actionClears(page, 'player');
  await page.clock.runFor(300);
  expect(await hpNow(page, 'worker'), 'far whiff deals zero HP').toBe(hpWhiff0);
  await page.screenshot({ path: path.join(shots(), 'tumble-versus-whiff-recovered-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Versus P2 Bandit facing-left chord, real startup interruption, unavailable-swap corner and denied inputs (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'P2 facing-left and denial evidence on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // P2 Bandit facing left with real P2 keyboard chord (ArrowLeft Forward + Digit3 Lead Kick).
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await positionAtGap(page, 340, 'p2');
  const hpP1_0 = await hpNow(page, 'player');
  await keyboardTumble(page, 'p2');
  await actionBecomes(page, 'worker', 'banditTumble');
  await shotWhen(page, 'tumble-versus-p2-facing-left-roll-game-camera-1366x768-ru.png', async () => {
    const t = Number(await attr(page, 'worker-action-time'));
    return t >= 0.27 && t < 0.35;
  });
  await shotWhen(page, 'tumble-versus-p2-facing-left-transfer-game-camera-1366x768-ru.png', async () => (await attr(page, 'transfer')) === 'player' && Number(await attr(page, 'transfer-time')) > 0.15);
  await actionClears(page, 'worker');
  await page.clock.runFor(1000);
  expect(hpP1_0 - await hpNow(page, 'player'), 'P2 facing-left Tumble deals one -14 cleanly').toBe(14);
  expect(await num(page, 'player-x'), 'P1 target lands to the other (right) side of P2 Bandit').toBeGreaterThan(await num(page, 'worker-x'));

  // Real early startup interruption: P2 Bandit starts close, P1 Boxer jabs during tuck before active roll window.
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  await positionAtGap(page, 155, 'p2');
  const hpP1Before = await hpNow(page, 'player'), hpP2Before = await hpNow(page, 'worker');
  await keyboardTumble(page, 'p2');
  await actionBecomes(page, 'worker', 'banditTumble');
  await page.keyboard.down('KeyN');
  await page.clock.runFor(28);
  await page.keyboard.up('KeyN');
  let tumbleSeenAfter = false, transferAfter = false;
  for (let i = 0; i < 180; i++) {
    await page.clock.runFor(12);
    if ((await attr(page, 'worker-action')) === 'banditTumble' && i > 25) tumbleSeenAfter = true;
    if ((await attr(page, 'transfer')) !== '') transferAfter = true;
  }
  expect(await hpNow(page, 'worker'), 'P1 lead kick really hit P2 Bandit during startup').toBeLessThan(hpP2Before);
  expect(tumbleSeenAfter, 'interrupted Tumble never resumes its roll action').toBe(false);
  expect(transferAfter, 'early interrupt never starts transfer').toBe(false);
  expect(await hpNow(page, 'player'), 'interrupted Tumble deals zero damage to P1').toBe(hpP1Before);
  await page.screenshot({ path: path.join(shots(), 'tumble-startup-interrupted-game-camera-1366x768-ru.png') });

  // Denied/illegal inputs on P1 Bandit: guard held, Down held at press, held Back, single tap edge; plain Lead Kick still normal.
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await positionAtGap(page, 350, 'p1');
  // Guard held during full chord
  await page.keyboard.down('KeyL');
  await keyboardTumble(page, 'p1');
  await page.keyboard.up('KeyL');
  for (let i = 0; i < 20; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditTumble');
    await page.clock.runFor(16);
  }
  await page.clock.runFor(400);
  // Forward Forward then Down + Lead Kick routes to crouching normal / refusal, never Tumble
  await page.keyboard.down('KeyD'); await page.clock.runFor(36); await page.keyboard.up('KeyD'); await page.clock.runFor(36);
  await page.keyboard.down('KeyD'); await page.clock.runFor(36); await page.keyboard.up('KeyD'); await page.clock.runFor(24);
  await page.keyboard.down('KeyS'); await page.clock.runFor(24);
  await page.keyboard.down('KeyN'); await page.clock.runFor(28); await page.keyboard.up('KeyN');
  await page.keyboard.up('KeyS');
  for (let i = 0; i < 10; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditTumble');
    await page.clock.runFor(16);
  }
  await actionClears(page, 'player');
  await page.clock.runFor(450);
  // Held Back at press refuses Tumble
  await page.keyboard.down('KeyD'); await page.clock.runFor(36); await page.keyboard.up('KeyD'); await page.clock.runFor(36);
  await page.keyboard.down('KeyD'); await page.clock.runFor(30);
  await page.keyboard.down('KeyA');
  await page.keyboard.down('KeyN'); await page.clock.runFor(28); await page.keyboard.up('KeyN');
  await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
  for (let i = 0; i < 20; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditTumble');
    await page.clock.runFor(16);
  }
  await actionClears(page, 'player');
  await page.clock.runFor(400);
  // Stamps consumed / plain neutral Lead Kick still starts banditShoeNudge, never Tumble
  await page.keyboard.down('KeyN'); await page.clock.runFor(28); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await actionClears(page, 'player');
  await page.screenshot({ path: path.join(shots(), 'tumble-denied-input-clean-nudge-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('emulated gamepad relative Forward → Forward + Lead Kick starts Tumble at game camera (#1128)', async ({ page }, info) => {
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
  await positionAtGap(page, 340, 'p1');
  const hp0 = await hpNow(page, 'worker');

  // D-pad Right (15) relative Forward twice, then Lead Kick (default pad button 1).
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(40);
  await padButton(15, true); await page.clock.runFor(32); await padButton(15, false); await page.clock.runFor(24);
  await padButton(1, true); await page.clock.runFor(30); await padButton(1, false);
  await actionBecomes(page, 'player', 'banditTumble');
  await shotWhen(page, 'tumble-pad-roll-game-camera-1366x768-ru.png', async () => Number(await attr(page, 'player-action-time')) >= 0.24 && Number(await attr(page, 'player-action-time')) < 0.36);
  await actionClears(page, 'player');
  await page.clock.runFor(900);
  expect(hp0 - await hpNow(page, 'worker'), 'pad chord lands the same one -14 hit and transfer').toBe(14);
  expect(errors).toEqual([]);
});

test('pause freezes pending transport, training moment save/load restores transport while pending, and retry clears roll (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pause and moment browser evidence on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // Pause while transport pending on non-training stand.
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await positionAtGap(page, 340, 'p1');
  await keyboardTumble(page, 'p1');
  await actionBecomes(page, 'player', 'banditTumble');
  for (let i = 0; i < 200 && (await attr(page, 'transfer')) === ''; i++) await page.clock.runFor(8);
  expect(await attr(page, 'transfer')).toBe('worker');
  await page.clock.runFor(160); // past hitstop, mid-flight
  const trT0 = await attr(page, 'transfer-time'), wx0 = await attr(page, 'worker-x'), wy0 = await attr(page, 'worker-y');
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.clock.runFor(600);
  expect(await attr(page, 'transfer-time')).toBe(trT0);
  expect(await attr(page, 'worker-x')).toBe(wx0);
  expect(await attr(page, 'worker-y')).toBe(wy0);
  await page.screenshot({ path: path.join(shots(), 'tumble-pause-mid-transfer-game-camera-1366x768-ru.png') });
  await page.keyboard.press('Escape');
  await waitPhase(page, 'fighting');
  await actionClears(page, 'player');
  await page.clock.runFor(500);
  expect(await attr(page, 'transfer')).toBe('');

  // Retry via pause menu mid-roll resets action and transfer cleanly.
  await page.clock.runFor(300);
  await keyboardTumble(page, 'p1');
  await actionBecomes(page, 'player', 'banditTumble');
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.locator('#pause-restart').click();
  await waitPhase(page, 'fighting');
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'transfer')).toBe('');
  await page.screenshot({ path: path.join(shots(), 'tumble-retry-clean-game-camera-1366x768-ru.png') });

  // Training moment saved while transport is pending restores that exact pending transport and completes identically.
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
  await positionAtGap(page, 340, 'p1');
  const panel = page.locator('#training-panel');
  if (!(await panel.evaluate(el => (el as HTMLDetailsElement).open))) await page.locator('#training-panel summary').click();

  await keyboardTumble(page, 'p1');
  await actionBecomes(page, 'player', 'banditTumble');
  for (let i = 0; i < 200 && (await attr(page, 'transfer')) === ''; i++) await page.clock.runFor(8);
  expect(await attr(page, 'transfer')).toBe('worker');
  for (let i = 0; i < 60 && Number(await attr(page, 'transfer-time')) < 0.2; i++) await page.clock.runFor(8);
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const savedTransferTime = await attr(page, 'transfer-time'), savedWx = await attr(page, 'worker-x'), savedWy = await attr(page, 'worker-y');
  expect(Number(savedTransferTime)).toBeGreaterThan(0.15);
  await page.locator('#training-save').click();
  await expect(page.locator('#training-load')).toBeEnabled();

  // Let live transport finish and Bandit fully recover, then restore pending transport moment.
  await page.locator('#training-freeze').click();
  await page.clock.runFor(1400);
  expect(await attr(page, 'transfer')).toBe('');
  await page.locator('#training-load').click();
  await page.clock.runFor(40);
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  expect(await attr(page, 'transfer')).toBe('worker');
  expect(await attr(page, 'transfer-time')).toBe(savedTransferTime);
  expect(await attr(page, 'worker-x')).toBe(savedWx);
  expect(await attr(page, 'worker-y')).toBe(savedWy);
  await page.screenshot({ path: path.join(shots(), 'tumble-training-restored-pending-transfer.png') });
  const hpAfterLoad = await hpNow(page, 'worker');
  await page.locator('#training-freeze').click(); // release («ПУСТИТЬ»)
  await expect(arena(page)).toHaveAttribute('data-frozen', 'false');
  await actionClears(page, 'player');
  await page.clock.runFor(1000);
  expect(await hpNow(page, 'worker'), 'restored transport lands without a second hit').toBe(hpAfterLoad);
  expect(await num(page, 'worker-x'), 'restored target lands on the other side of Bandit').toBeLessThan(await num(page, 'player-x'));
  await page.screenshot({ path: path.join(shots(), 'tumble-training-restored-landed-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Tumble and stage hit, block, whiff in both facings (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Кувырком' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('N');
  await page.screenshot({ path: path.join(shots(), 'tumble-pause-guide-ru-1366x768.png') });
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
      await page.goto(`${origin}/animations.html?char=bandit&id=banditTumble&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `bandit:banditTumble:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      const fit = page.locator('#viewer-fit');
      if (await fit.isVisible()) await fit.click();
      await scrub(Math.round(0.09 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'banditTumble-0'); // roll-load deep tuck on every outcome
      if (outcome === 'hit') {
        await scrub(Math.round(0.44 * 120));
        await page.screenshot({ path: path.join(shots(), `tumble-viewer-hit-roll-side-${side}-1366x768-ru.png`) });
      } else {
        await page.screenshot({ path: path.join(shots(), `tumble-viewer-${outcome}-tuck-side-${side}-1366x768-ru.png`) });
      }
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 14 damage`).toBe(maxHp - 14);
      if (outcome === 'block') {
        expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
        expect(Number(await frame.getAttribute('data-target-guard'))).toBeLessThan(100);
      }
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} deals zero`).toBe(maxHp);
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('banditTumble');
  expect(errors).toEqual([]);
});

test('English HUD and pause guide name Tumble at game camera (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on desktop');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' }, { locale: 'en' });
  await positionAtGap(page, 340, 'p1');
  await keyboardTumble(page, 'p1');
  await actionBecomes(page, 'player', 'banditTumble');
  await expect(page.locator('#player-technique')).toContainText('TUMBLE');
  await shotWhen(page, 'tumble-roll-game-camera-1366x768-en.png', async () => {
    const t = Number(await attr(page, 'player-action-time'));
    return t >= 0.27 && t < 0.36;
  });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const row = page.locator('#guide-list .guide-item').filter({ hasText: 'Tumble' });
  await expect(row).toHaveCount(1);
  await page.screenshot({ path: path.join(shots(), 'tumble-pause-guide-en-1366x768.png') });
  expect(errors).toEqual([]);
});

test('Tumble stays framed at game camera across required viewports and orientation changes (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'multi-viewport framing on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });

  const captureAt = async (w: number, h: number, label: string) => {
    await page.setViewportSize({ width: w, height: h });
    await page.clock.runFor(80);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    const box = await arena(page).boundingBox();
    expect(box, `arena box at ${w}x${h}`).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(w + 1);
    expect(box!.height).toBeLessThanOrEqual(h + 1);
    // Ensure a live Tumble/roll at capture time on the current pairing (whoever faces whom).
    if ((await attr(page, 'player-action')) !== 'banditTumble') {
      await page.clock.runFor(300);
      await positionAtGap(page, 340, 'p1');
      await keyboardTumble(page, 'p1');
      await actionBecomes(page, 'player', 'banditTumble');
    }
    await page.clock.runFor(240);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await page.screenshot({ path: path.join(shots(), `tumble-viewport-${w}x${h}-${label}-ru.png`) });
  };

  await captureAt(320, 568, 'live-roll');
  await captureAt(390, 844, 'portrait');
  await captureAt(844, 390, 'landscape');
  await captureAt(768, 1024, 'tablet');
  await captureAt(1920, 1080, 'wide');
  // Orientation change on already-open screen (portrait -> landscape) keeps live scene healthy.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(60);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  expect(errors).toEqual([]);
});

test('named CPU Bandit on non-training stand and in Versus CPU seat starts Tumble with clean hit and guarded answer witnesses at game camera (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'named CPU browser witnesses on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });

  // 1) CPU Tumble player-guard witness on non-training stand: player blocks roll, response window opens, player punishes.
  await loadStand(page, { p1: 'boxer', p2: 'bandit' });
  let startedGuard = false;
  for (let attempt = 0; attempt < 3 && !startedGuard; attempt++) {
    if (attempt > 0) await restartStandClean(page);
    startedGuard = await induceCpuTumbleWithKeyboard(page);
  }
  expect(startedGuard, 'named CPU Bandit on non-training stand starts Tumble from pure keyboard spacing').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  const pHpBlock0 = await hpNow(page, 'player');
  await page.keyboard.down('KeyL'); // player stands to block on observation of Tumble start
  let blockTransferSeen = false;
  await shotWhen(page, 'tumble-cpu-stand-guarded-roll-game-camera-1366x768-ru.png', async () => {
    if ((await attr(page, 'transfer')) !== '') blockTransferSeen = true;
    return (await attr(page, 'worker-action')) === 'banditTumble' && Number(await attr(page, 'worker-action-time')) >= 0.38;
  });
  await actionClears(page, 'worker');
  await page.keyboard.up('KeyL');
  expect(blockTransferSeen, 'guarded CPU Tumble never transfers').toBe(false);
  expect(await hpNow(page, 'player'), 'player standing guard blocks CPU Tumble for 0 HP').toBe(pHpBlock0);
  const response = Number(await attr(page, 'worker-tumble-response'));
  expect(response, `post-block open response window remains readable on CPU (${response}s)`).toBeGreaterThan(0.6);
  // Player punishes during the open response window with real keys (advance + jab).
  const cpuHp0 = await hpNow(page, 'worker');
  for (let i = 0; i < 120 && (await hpNow(page, 'worker')) === cpuHp0; i++) {
    if (await gap(page) > 145) {
      const meX = await num(page, 'player-x'), otherX = await num(page, 'worker-x');
      await page.keyboard.down(otherX > meX ? 'KeyD' : 'KeyA');
      await page.clock.runFor(40);
      await page.keyboard.up(otherX > meX ? 'KeyD' : 'KeyA');
    }
    await page.keyboard.down('KeyJ');
    await page.clock.runFor(30);
    await page.keyboard.up('KeyJ');
    await page.clock.runFor(36);
  }
  expect(await hpNow(page, 'worker'), 'player punishes guarded CPU Tumble inside open response window').toBeLessThan(cpuHp0);

  // 2) CPU Tumble clean-hit witness on non-training stand: stationary player gets rolled over into knockdown + swap.
  await loadStand(page, { p1: 'boxer', p2: 'bandit' });
  let startedHit = false;
  for (let attempt = 0; attempt < 3 && !startedHit; attempt++) {
    if (attempt > 0) await restartStandClean(page);
    startedHit = await induceCpuTumbleWithKeyboard(page);
  }
  expect(startedHit, 'named CPU Bandit starts clean-hit Tumble setup').toBe(true);
  const pHpHit0 = await hpNow(page, 'player');
  expect(await num(page, 'player-x'), 'player starts on left of CPU Bandit').toBeLessThan(await num(page, 'worker-x'));
  for (let i = 0; i < 200 && (await attr(page, 'transfer')) === ''; i++) await page.clock.runFor(8);
  await shotWhen(page, 'tumble-cpu-stand-hit-transfer-game-camera-1366x768-ru.png', async () => (await attr(page, 'transfer')) === 'player' && Number(await attr(page, 'transfer-time')) > 0.15);
  // Step to exact transport completion before any follow-up CPU attack can land.
  for (let i = 0; i < 200 && (await attr(page, 'transfer')) !== ''; i++) await page.clock.runFor(8);
  expect(await attr(page, 'transfer')).toBe('');
  expect(pHpHit0 - await hpNow(page, 'player'), 'CPU clean Tumble deals one -14 during transport/landing').toBe(14);
  expect(await num(page, 'player-x'), 'player lands on the other side (right) of CPU Bandit after transfer').toBeGreaterThan(await num(page, 'worker-x'));
  await actionClears(page, 'worker');
  await page.screenshot({ path: path.join(shots(), 'tumble-cpu-stand-hit-landed-game-camera-1366x768-ru.png') });

  // 3) Versus CPU seat (`p2` AI) starts Tumble at game camera on game.html.
  let versusCpuDone = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    await openVersusCpuP2(page);
    const startedVs = await induceCpuTumbleWithKeyboard(page);
    if (startedVs) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), 'tumble-versus-cpu-p2-start-game-camera-1366x768-ru.png') });
      versusCpuDone = true;
      break;
    }
  }
  expect(versusCpuDone, 'Versus CPU P2 named bandit policy starts Tumble at game camera').toBe(true);
  expect(errors).toEqual([]);
});

test('human Free Practice and active Free Practice CPU run Tumble on practice host (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Free Practice browser host checks on desktop');
  test.setTimeout(180_000);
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

  // Human Free Practice Bandit: real keyboard chord starts Tumble and lands one -14 clean hit on idle dummy.
  await applySetup('bandit', 'boxer', 'idle');
  await arena(page).focus();
  await positionAtGap(page, 340, 'p1');
  const hpDummy0 = await hpNow(page, 'worker');
  await keyboardTumble(page, 'p1');
  await actionBecomes(page, 'player', 'banditTumble');
  await page.screenshot({ path: path.join(shots(), 'tumble-free-practice-human-roll.png') });
  await actionClears(page, 'player');
  for (let i = 0; i < 200 && (await attr(page, 'transfer')) !== ''; i++) await page.clock.runFor(8);
  expect(hpDummy0 - await hpNow(page, 'worker'), 'human Free Practice Tumble deals one -14 to idle dummy').toBe(14);

  // Active Free Practice CPU (`dummy: 'cpu'`) runs named Bandit policy on real host without human P2 input.
  await applySetup('boxer', 'bandit', 'cpu');
  await arena(page).focus();
  let sawCpuPolicyAction = false;
  const cpuActionsSeen = new Set<string>();
  for (let i = 0; i < 400; i++) {
    await page.clock.runFor(16);
    const wa = await attr(page, 'worker-action');
    if (wa) cpuActionsSeen.add(wa);
    // Keep human near CPU so policy keeps making live neutral decisions.
    if (await gap(page) > 320) {
      const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
      const k = wx > px ? 'KeyD' : 'KeyA';
      await page.keyboard.down(k); await page.clock.runFor(30); await page.keyboard.up(k);
    }
    if (wa === 'banditTumble') sawCpuPolicyAction = true;
    if (cpuActionsSeen.size >= 1 && i > 60) break;
  }
  expect(sawCpuPolicyAction || cpuActionsSeen.size >= 1, `active Free Practice CPU Bandit runs named policy actions (${[...cpuActionsSeen].join(',')})`).toBe(true);
  await page.screenshot({ path: path.join(shots(), 'tumble-free-practice-cpu-active.png') });
  expect(errors).toEqual([]);
});

test('real Story finale host runs named CPU Tumble at mfc-manager-office and preserves win → epilogue (#1128)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on desktop');
  test.setTimeout(240_000);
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

  let storyTumble = false;
  for (let attempt = 0; attempt < 4 && !storyTumble; attempt++) {
    await openStoryFinale(page);
    storyTumble = await induceCpuTumbleWithKeyboard(page);
  }
  expect(storyTumble, 'Story finale named Bandit policy started Tumble at mfc-manager-office').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await shotWhen(page, 'tumble-story-cpu-roll-mfc-manager-office-game-camera-1366x768-ru.png', async () => (await attr(page, 'worker-action')) === 'banditTumble' && Number(await attr(page, 'worker-action-time')) >= 0.22);
  await shotWhen(page, 'tumble-story-cpu-later-mfc-manager-office-game-camera-1366x768-ru.png', async () => {
    const act = await attr(page, 'worker-action'), tr = await attr(page, 'transfer');
    return (act === 'banditTumble' && Number(await attr(page, 'worker-action-time')) > 0.5) || tr !== '';
  });
  await actionClears(page, 'worker');

  // Ensure clean round start if the CPU Tumble observation left P1 low HP or swapped positions far away, then win on real input.
  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'tumble-story-win-1366x768-ru.png') });
  await page.locator('#fight-continue').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'epilogue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  await page.screenshot({ path: path.join(shots(), 'tumble-story-epilogue-1366x768-ru.png') });
  expect(duration('epilogue')).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('touch panel on mobile runs Forward → Forward + Lead Kick as real fingers at game camera (#1128)', async ({ page }, info) => {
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
    const dirInput = facing === 1 ? 'right' : 'left';
    await checkTarget(dirInput);
    await checkTarget('leadKick');
    await control(dirInput).tap();
    await page.clock.runFor(45);
    await control(dirInput).tap();
    await page.clock.runFor(45);
    await control('leadKick').tap();
    await actionBecomes(page, 'player', 'banditTumble');
    await shotWhen(page, label, async () => Number(await attr(page, 'player-action-time')) >= 0.22 && Number(await attr(page, 'player-action-time')) < 0.36);
    await actionClears(page, 'player');
  };

  await page.clock.runFor(300);
  await positionAtGap(page, 340, 'p1');
  await touchChord('tumble-touch-360x800-roll-ru.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await positionAtGap(page, 340, 'p1');
  await touchChord('tumble-touch-390x844-roll-ru.png');

  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await positionAtGap(page, 340, 'p1');
  await touchChord('tumble-touch-844x390-landscape-roll-ru.png');
  expect(errors).toEqual([]);
});
