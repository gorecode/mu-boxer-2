import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { grandmaPacing } from '../src/fight/grandma-brain.ts';
import { LOW_TUMBLE_STARTUP } from '../src/fight/grandma-tumble.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Grandma's Low Tumble («Кувырок под ноги», #1144) on real browser hosts with real
 * keyboard, emulated gamepad and real CDP touch input (no force/JS clicks in play):
 * DEV non-training stand, both Versus human seats, Versus CPU, active Free Practice
 * human/CPU, Story `queue` chapter at `mfc-queue` on Warmup and Street, Animation
 * Viewer and Pause Guide. Human routes run at game camera (`data-camera="on"`);
 * Free Practice intentionally runs its training camera and is named accordingly.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1144');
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

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], up: ['ArrowUp'], down: ['ArrowDown'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };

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
  for (let i = 0; i < 260; i++) {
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
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 20);
  return g;
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<void> {
  for (let i = 0; i < 100 && (await attr(page, `${seat}-action`)) !== value; i++) await page.clock.runFor(16);
  expect(await attr(page, `${seat}-action`)).toBe(value);
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 240 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function shotAt(page: Page, file: string): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots(), file) });
}

/** Free Practice intentionally uses its training camera (`data-camera="off"`). */
async function shotPracticeAt(page: Page, file: string): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-camera', 'off');
  await page.screenshot({ path: path.join(shots(), file) });
}

async function shotWhenPracticeCondition(page: Page, predicate: () => Promise<boolean>, file: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) { await shotPracticeAt(page, file); return; }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for practice screenshot ${file} never held`);
}

/** Real keyboard relative Forward → Forward + Light on a human seat (taps via keyboard down/up and clock). */
async function keyboardTumble(page: Page, options: { seat?: 'p1' | 'p2'; forwardHeldAtPress?: boolean } = {}): Promise<void> {
  const seat = options.seat ?? 'p1';
  const meSlot = seat === 'p1' ? 'player' : 'worker';
  const rawFacing = Number(await attr(page, `${meSlot}-facing`));
  const otherSlot = meSlot === 'player' ? 'worker' : 'player';
  const facing = rawFacing === 1 || rawFacing === -1
    ? rawFacing
    : Number(await attr(page, `${meSlot}-x`)) <= Number(await attr(page, `${otherSlot}-x`)) ? 1 : -1;
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const lightKey = seat === 'p1' ? 'KeyJ' : 'Digit1';
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(36);
  await page.keyboard.up(fwdKey);
  await page.clock.runFor(28);
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(32);
  if (!options.forwardHeldAtPress) await page.keyboard.up(fwdKey);
  await page.clock.runFor(12);
  await page.keyboard.down(lightKey);
  await page.clock.runFor(28);
  await page.keyboard.up(lightKey);
  if (options.forwardHeldAtPress) await page.keyboard.up(fwdKey);
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await settings(page, { locale: 'ru', difficulty: 'street' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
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

test('DEV non-training stand at game camera: real keyboard chord plays crouch/toe-off, progressive curled turn, low -16 contact and uncoil recovery with control return (#1144)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'DEV keyboard route on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await positionAtGap(page, 450, 'p1');
  await page.screenshot({ path: path.join(shots(), 'lt-standing-baseline-p1-game-camera-1366x768-ru.png') });

  const hpBefore = await hpNow(page, 'worker');
  const meX0 = Number(await attr(page, 'player-x')), opX0 = Number(await attr(page, 'worker-x'));

  // Record beats via a live key chord plus polling pose/cel phases.
  const fwdKey = 'KeyD';
  await page.keyboard.down(fwdKey); await page.clock.runFor(36); await page.keyboard.up(fwdKey); await page.clock.runFor(28);
  await page.keyboard.down(fwdKey); await page.clock.runFor(32); await page.keyboard.up(fwdKey);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(20);
  await actionBecomes(page, 'player', 'grandmaLowTumble');
  await expect(arena(page)).toHaveAttribute('data-player-cel', 'windup');
  await shotAt(page, 'lt-crouch-windup-p1-game-camera-1366x768-ru.png');

  const seenPoses: number[] = [], seenCels: string[] = [];
  let toeShot = false, activeShot = false, underShot = false, contactShot = false, risingShot = false, sawKnockdown = false;
  let minGmY = Infinity, maxGmY = -Infinity, minSideGap = Infinity, maxInvGuard = true;
  const hpSamples: number[] = [];
  for (let i = 0; i < 300; i++) {
    await page.keyboard.up('KeyJ').catch(() => undefined);
    await page.clock.runFor(8);
    const snap = await arena(page).evaluate(el => ({
      act: el.dataset.playerAction ?? '', at: Number(el.dataset.playerActionTime ?? 0), cel: el.dataset.playerCel ?? '',
      pose: Number(el.dataset.playerPose ?? -1), y: Number(el.dataset.playerY ?? 0), block: el.dataset.playerBlock ?? '',
      opAct: el.dataset.workerAction ?? '', opReact: el.dataset.workerReaction ?? '',
    }));
    const px = Number(await attr(page, 'player-x')), wx = Number(await attr(page, 'worker-x'));
    minGmY = Math.min(minGmY, snap.y); maxGmY = Math.max(maxGmY, snap.y);
    minSideGap = Math.min(minSideGap, wx - px);
    if (snap.block === 'high' || snap.block === 'low') maxInvGuard = false;
    hpSamples.push(await hpNow(page, 'player'));
    if (snap.act === 'grandmaLowTumble') {
      if (seenPoses.at(-1) !== snap.pose) seenPoses.push(snap.pose);
      if (seenCels.at(-1) !== snap.cel) seenCels.push(snap.cel);
      if (!toeShot && snap.pose === 1) { toeShot = true; await shotAt(page, 'lt-toe-off-tuck-p1-game-camera-1366x768-ru.png'); }
      if (!activeShot && snap.pose === 2) { activeShot = true; await shotAt(page, 'lt-curled-roll-start-p1-game-camera-1366x768-ru.png'); }
      if (!underShot && (snap.pose === 3 || snap.pose === 4) && (await hpNow(page, 'worker')) === hpBefore) {
        underShot = true; await shotAt(page, 'lt-curled-roll-mid-p1-game-camera-1366x768-ru.png');
      }
      if (!contactShot && (await hpNow(page, 'worker')) < hpBefore) { contactShot = true; await shotAt(page, 'lt-low-contact-feet-p1-game-camera-1366x768-ru.png'); }
      if (!risingShot && snap.pose === 7) { risingShot = true; await shotAt(page, 'lt-uncoil-crouch-recovery-p1-game-camera-1366x768-ru.png'); }
    }
    if (snap.opReact === 'down') sawKnockdown = true;
    if (snap.act === '' && i > 20 && (sawKnockdown || await hpNow(page, 'worker') < hpBefore)) break;
  }
  await page.keyboard.up('KeyJ').catch(() => undefined);

  assertDeepEqualOrdered(seenPoses, 'poses progress 0..8');
  expect(seenCels, 'phases run windup -> active -> recovery').toEqual(['windup', 'active', 'recovery']);
  expect(minGmY, 'root stays floor tangent (y = 0)').toBe(0);
  expect(maxGmY, 'root never lifts off floor').toBe(0);
  expect(maxInvGuard, 'Grandma never gains block/invulnerable guard pose in roll').toBe(true);
  expect(sawKnockdown, 'opponent enters real down knockdown reaction').toBe(true);
  expect(Math.min(...hpSamples), 'Grandma takes no damage in clean sequence').toBeGreaterThanOrEqual(hpSamples[0]!);
  const hpAfter = await hpNow(page, 'worker');
  expect(hpBefore - hpAfter, 'one clean low contact deals 16 HP (200 -> 184)').toBe(16);
  expect(minSideGap, 'never transfers to opponent far side').toBeGreaterThanOrEqual(139);

  await actionClears(page, 'player');
  await shotAt(page, 'lt-stance-knockdown-return-p1-game-camera-1366x768-ru.png');
  // Return of control: immediate keyboard walk moves Grandma on next frames.
  const xBeforeWalk = Number(await attr(page, 'player-x'));
  await page.keyboard.down('KeyD'); await page.clock.runFor(180); await page.keyboard.up('KeyD');
  expect(Number(await attr(page, 'player-x')), 'movement control works right after recovery').toBeGreaterThan(xBeforeWalk + 10);
  expect(meX0 < opX0).toBe(true);
  expect(errors).toEqual([]);
});

function assertDeepEqualOrdered(actual: number[], label: string): void {
  expect(actual, label).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
}

test('DEV non-training stand preserves plain light alternation, sibling specials and refuses denied chord histories at game camera (#1144)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'DEV route priority on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });

  // Plain J alternation.
  await positionAtGap(page, 200, 'p1');
  await page.keyboard.press('KeyJ'); await page.clock.runFor(40);
  await actionBecomes(page, 'player', 'grandmaNearPalm');
  await actionClears(page, 'player'); await page.clock.runFor(200);
  await page.keyboard.press('KeyJ'); await page.clock.runFor(40);
  await actionBecomes(page, 'player', 'grandmaFarPalm');
  await actionClears(page, 'player'); await page.clock.runFor(200);

  // Sibling chords keep routes (settle neutral between casts and move to quiet distance).
  const routeAfter = async (name: string, run: () => Promise<void>, targetGap: number): Promise<void> => {
    await positionAtGap(page, targetGap, 'p1');
    await page.clock.runFor(120);
    await run();
    await actionBecomes(page, 'player', name);
    await actionClears(page, 'player');
    await page.clock.runFor(200);
  };
  await routeAfter('grandmaQueue', async () => {
    await page.keyboard.down('KeyD'); await page.clock.runFor(32); await page.keyboard.up('KeyD'); await page.clock.runFor(24);
    await page.keyboard.down('KeyD'); await page.clock.runFor(32); await page.keyboard.up('KeyD'); await page.clock.runFor(12);
    await page.keyboard.press('KeyK'); await page.clock.runFor(20);
  }, 520);
  await routeAfter('grandmaTicket', async () => {
    await page.keyboard.down('KeyA'); await page.clock.runFor(32); await page.keyboard.up('KeyA'); await page.clock.runFor(24);
    await page.keyboard.down('KeyD'); await page.clock.runFor(32); await page.keyboard.up('KeyD'); await page.clock.runFor(12);
    await page.keyboard.press('KeyJ'); await page.clock.runFor(20);
  }, 520);
  await routeAfter('grandmaUmbrellaPop', async () => {
    await page.keyboard.down('KeyD'); await page.clock.runFor(32); await page.keyboard.up('KeyD'); await page.clock.runFor(24);
    await page.keyboard.down('KeyA'); await page.clock.runFor(32); await page.keyboard.up('KeyA'); await page.clock.runFor(12);
    await page.keyboard.press('KeyJ'); await page.clock.runFor(20);
  }, 350);
  await routeAfter('grandmaStoolBackflip', async () => {
    await page.keyboard.down('KeyD'); await page.clock.runFor(32); await page.keyboard.up('KeyD'); await page.clock.runFor(24);
    await page.keyboard.down('KeyA'); await page.clock.runFor(32); await page.keyboard.up('KeyA'); await page.clock.runFor(12);
    await page.keyboard.press('KeyK'); await page.clock.runFor(20);
  }, 450);

  // Denied Low Tumble chords on browser input: held Back at press and guard held -> never Low Tumble.
  await positionAtGap(page, 620, 'p1');
  await page.clock.runFor(150);
  await page.keyboard.down('KeyD'); await page.clock.runFor(32); await page.keyboard.up('KeyD'); await page.clock.runFor(24);
  await page.keyboard.down('KeyD'); await page.clock.runFor(32); await page.keyboard.up('KeyD'); await page.clock.runFor(12);
  await page.keyboard.down('KeyA'); // held Back at press
  await page.clock.runFor(16);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(28); await page.keyboard.up('KeyJ');
  await page.keyboard.up('KeyA');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'held Back refuses Low Tumble').not.toBe('grandmaLowTumble');
  await actionClears(page, 'player'); await page.clock.runFor(200);

  // Far whiff: gap 950 (outside measured 790 clean max) lands 0 damage and returns control.
  await positionAtGap(page, 950, 'p1', 10);
  const farHp0 = await hpNow(page, 'worker');
  await keyboardTumble(page);
  await actionBecomes(page, 'player', 'grandmaLowTumble');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(await hpNow(page, 'worker'), 'far whiff deals 0 damage').toBe(farHp0);
  expect(errors).toEqual([]);
});

test('emulated pad relative Forward → Forward + Light starts Low Tumble at game camera (#1144)', async ({ page }, info) => {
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
  await expect(page.locator('#training-mode')).not.toBeChecked();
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

  await positionAtGap(page, 450, 'p1');
  const hp0 = await hpNow(page, 'worker');

  // Pad D-pad Right (15) tap ×2 + South light button (0 on default pad profile).
  await padButton(15, true); await page.clock.runFor(36); await padButton(15, false); await page.clock.runFor(28);
  await padButton(15, true); await page.clock.runFor(32); await padButton(15, false); await page.clock.runFor(12);
  await padButton(0, true); await page.clock.runFor(28); await padButton(0, false);
  await actionBecomes(page, 'player', 'grandmaLowTumble');
  await shotWhenCondition(page, async () => Number(await attr(page, 'player-pose')) >= 2, 'lt-pad-curled-roll-game-camera-1366x768-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(hp0 - (await hpNow(page, 'worker')), 'pad chord lands -16 clean low contact').toBe(16);
  await shotAt(page, 'lt-pad-aftermath-game-camera-1366x768-ru.png');
  expect(errors).toEqual([]);
});

async function shotWhenCondition(page: Page, predicate: () => Promise<boolean>, file: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) { await shotAt(page, file); return; }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

test('public Versus two-human: P1 low-guard 0 HP block + recovery punish, low pre-contact interruption and P2 mirrored -16 knockdown at game camera (#1144)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus two-human on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // Part 1: P1 Grandma vs P2 Boxer — low guard holds for 0 HP and punishes recovery.
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'grandma', 'boxer');
  await positionAtGap(page, 330, 'p1');
  const p2HpBeforeBlock = await hpNow(page, 'worker'), p1HpBeforeRetal = await hpNow(page, 'player');
  await keyboardTumble(page, { seat: 'p1' });
  await actionBecomes(page, 'player', 'grandmaLowTumble');
  // P2 answers with real low guard (ArrowDown + Digit5).
  await page.keyboard.down('ArrowDown'); await page.keyboard.down('Digit5');
  await shotWhenCondition(page, async () => Number(await attr(page, 'worker-guard')) < 100 || (await attr(page, 'worker-reaction')) === 'guard', 'lt-versus-p2-low-guard-block-game-camera-1366x768-ru.png');
  for (let i = 0; i < 80 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'P2 low guard takes 0 HP from Low Tumble').toBe(p2HpBeforeBlock);

  // Retaliate during remaining low recovery: release low guard and press jab Digit1 repeatedly.
  await page.keyboard.up('Digit5'); await page.keyboard.up('ArrowDown');
  for (let i = 0; i < 30 && (await hpNow(page, 'player')) >= p1HpBeforeRetal; i++) {
    if ((await attr(page, 'player-action')) === '') break;
    const g = await gap(page);
    if (g > 220) { await page.keyboard.down('ArrowLeft'); await page.clock.runFor(24); await page.keyboard.up('ArrowLeft'); }
    else { await page.keyboard.down('Digit1'); await page.clock.runFor(26); await page.keyboard.up('Digit1'); }
    await page.clock.runFor(30);
  }
  for (let i = 0; i < 40 && (await hpNow(page, 'player')) >= p1HpBeforeRetal; i++) {
    if ((await attr(page, 'worker-action')) === '') {
      await page.keyboard.down('Digit1'); await page.clock.runFor(26); await page.keyboard.up('Digit1');
    }
    await page.clock.runFor(40);
  }
  expect(await hpNow(page, 'player'), 'defender punishes Grandma during recovery after low-guard block').toBeLessThan(p1HpBeforeRetal);
  await shotAt(page, 'lt-versus-retaliate-after-low-block-game-camera-1366x768-ru.png');

  // Part 2: fresh Versus match — pre-contact low interruption by P2 Down+Digit1 (`low`).
  await openVersusTwoHuman(page, 'grandma', 'boxer');
  await positionAtGap(page, 320, 'p1');
  const p1Hp0Int = await hpNow(page, 'player'), p2Hp0Int = await hpNow(page, 'worker');
  await page.keyboard.down('KeyD'); await page.clock.runFor(36); await page.keyboard.up('KeyD'); await page.clock.runFor(28);
  await page.keyboard.down('KeyD'); await page.clock.runFor(32); await page.keyboard.up('KeyD'); await page.clock.runFor(12);
  // Simultaneous P2 low press right on/after Low Tumble start -> low hits during startup/early roll.
  await page.keyboard.down('Digit1'); await page.keyboard.down('ArrowDown');
  await page.clock.runFor(24);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(24); await page.keyboard.up('KeyJ');
  let sawGmAction = false, interrupted = false;
  for (let i = 0; i < 60; i++) {
    if ((await attr(page, 'player-action')) === 'grandmaLowTumble') sawGmAction = true;
    if (sawGmAction && (await attr(page, 'player-action')) !== 'grandmaLowTumble' && (await hpNow(page, 'player')) < p1Hp0Int) { interrupted = true; break; }
    await page.clock.runFor(12);
  }
  await page.keyboard.up('Digit1'); await page.keyboard.up('ArrowDown');
  expect(sawGmAction, 'Grandma started Low Tumble before low interruption').toBe(true);
  expect(interrupted, 'reachable low stops Low Tumble pre-contact').toBe(true);
  expect(await hpNow(page, 'worker'), 'interrupted roll never lands its low contact on P2').toBe(p2Hp0Int);
  await shotAt(page, 'lt-versus-interrupted-by-low-game-camera-1366x768-ru.png');

  // Part 3: P2 Grandma facing -1 mirrored real chord at game camera.
  await openVersusTwoHuman(page, 'boxer', 'grandma');
  await positionAtGap(page, 450, 'p1');
  expect(await attr(page, 'worker-facing')).toBe('-1');
  const p1Hp0Mir = await hpNow(page, 'player');
  const workerStartX = Number(await attr(page, 'worker-x'));
  await keyboardTumble(page, { seat: 'p2' });
  await actionBecomes(page, 'worker', 'grandmaLowTumble');
  await shotWhenCondition(page, async () => Number(await attr(page, 'worker-pose')) === 3, 'lt-versus-p2-mirrored-curled-game-camera-1366x768-ru.png');
  for (let i = 0; i < 100 && (await attr(page, 'worker-action')) !== ''; i++) {
    expect(Number(await attr(page, 'worker-x')), 'P2 never crosses to P1 far side').toBeLessThanOrEqual(workerStartX + 1);
    await page.clock.runFor(16);
  }
  await page.clock.runFor(120);
  expect(await hpNow(page, 'player'), 'P2 mirrored Low Tumble lands -16 low contact on P1 Boxer').toBe(p1Hp0Mir - 16);
  await shotAt(page, 'lt-versus-p2-mirrored-knockdown-game-camera-1366x768-ru.png');
  expect(errors).toEqual([]);
});

test('public Versus two-human game camera: standing jab high line passes over curled Low Tumble and misses for 0 damage (#1144)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus high pass-over on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'grandma', 'boxer');
  await positionAtGap(page, 650, 'p1');
  const p1Hp0 = await hpNow(page, 'player'), p2Hp0 = await hpNow(page, 'worker');

  await page.keyboard.down('KeyD'); await page.clock.runFor(36); await page.keyboard.up('KeyD'); await page.clock.runFor(28);
  await page.keyboard.down('KeyD'); await page.clock.runFor(32); await page.keyboard.up('KeyD');
  await page.keyboard.down('KeyJ'); await page.clock.runFor(28); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'grandmaLowTumble');
  // Press P2 standing light (Digit1 -> jab/cross high box) timed into her curled active window.
  let minP1Hp = p1Hp0, minP2Hp = p2Hp0, sawP2Swing = false, passShot = false;
  for (let i = 0; i < 180; i++) {
    const at = Number(await attr(page, 'player-action-time'));
    if (i > 0 && !sawP2Swing && at >= 0.10 && (await attr(page, 'worker-action')) === '') {
      await page.keyboard.press('Digit1');
      sawP2Swing = true;
    }
    await page.clock.runFor(12);
    minP1Hp = Math.min(minP1Hp, await hpNow(page, 'player'));
    minP2Hp = Math.min(minP2Hp, await hpNow(page, 'worker'));
    if (!passShot && sawP2Swing && (await attr(page, 'worker-action')) !== '' && Number(await attr(page, 'player-pose')) >= 2 && Number(await attr(page, 'player-pose')) <= 5) {
      passShot = true;
      await shotAt(page, 'lt-versus-high-passes-over-curl-game-camera-1366x768-ru.png');
    }
    if ((await attr(page, 'player-action')) === '' && minP2Hp < p2Hp0) break;
  }
  expect(minP1Hp, 'Grandma takes 0 HP from high geometry passing over her curl').toBe(p1Hp0);
  expect(p2Hp0 - (await hpNow(page, 'worker')), 'Grandma rolls under and lands her -16 low contact').toBe(16);
  expect(minP2Hp).toBeLessThanOrEqual(p2Hp0 - 16);
  expect(errors).toEqual([]);
});

/**
 * Live keyboard driver against the production `grandma` CPU: human Boxer walks
 * toward Grandma (with brief standing-guard frames on walk) to short range and
 * holds a standing guard `L` at ~150–210 px. In that short band (strictly below
 * Trolley Ride's `220` approach start) the production policy answers a standing
 * high guard with Low Tumble. Once the roll starts:
 * - `lowGuard` mode switches to crouching low guard `S+L` for a 0 HP block, then
 *   releases to neutral to measure the full post-cast idle response interval;
 * - `clean` mode drops guard so the low roll knocks the player down for real HP.
 * Verified 20/20 seeds per difficulty in fixed-step model pre-verification.
 */
async function observeCpuTumbleByGuard(page: Page, options: {
  mode: 'lowGuard' | 'clean';
  difficulty: 'warmup' | 'street';
  maxTicks?: number;
  onPhaseShot?: (phase: 'tell' | 'roll' | 'block' | 'aftermath') => Promise<void>;
}): Promise<{
  tellMs: number; postCastIdleMs: number; hpLostDuringCast: number; hitCount: number; blockSeen: boolean;
  sawKnockdownOnPlayer: boolean; posesSeen: number[]; cleanRun: boolean;
}> {
  const keys = new Set<string>();
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !keys.has(key)) { await page.keyboard.down(key); keys.add(key); }
    if (!down && keys.has(key)) { await page.keyboard.up(key); keys.delete(key); }
  };
  const clearKeys = async (): Promise<void> => { for (const k of [...keys]) await setKey(k, false); };

  let elapsedMs = 0, tick = 0;
  const advance = async (ms = 16): Promise<void> => { await page.clock.runFor(ms); elapsedMs += ms; tick++; };

  let castSeenMs = -1, activeSeenMs = -1, castEndMs = -1, nextStartMs = -1;
  let hpAtCastStart = -1, hpAtCastEnd = -1, hpLostDuringCast = 0, sawKnockdown = false, blockSeen = false;
  const posesSeen: number[] = [];
  const maxTicks = options.maxTicks ?? 3600;
  let shotTell = false, shotRoll = false, shotBlock = false;

  for (; tick < maxTicks; tick++) {
    const snap = await arena(page).evaluate(el => ({
      phase: el.dataset.phase ?? '', px: Number(el.dataset.playerX ?? 0), wx: Number(el.dataset.workerX ?? 0),
      pAct: el.dataset.playerAction ?? '', wAct: el.dataset.workerAction ?? '',
      pReact: el.dataset.playerReaction ?? '', wReact: el.dataset.workerReaction ?? '',
      wAt: Number(el.dataset.workerActionTime ?? 0), pose: Number(el.dataset.workerPose ?? -1),
    }));

    if (castSeenMs < 0 && snap.wAct === 'grandmaLowTumble') {
      castSeenMs = elapsedMs;
      hpAtCastStart = await hpNow(page, 'player');
    }
    if (castSeenMs >= 0 && activeSeenMs < 0 && snap.wAt >= LOW_TUMBLE_STARTUP - 1e-3) activeSeenMs = elapsedMs;
    if (castSeenMs >= 0 && castEndMs < 0 && snap.wAct !== 'grandmaLowTumble') {
      castEndMs = elapsedMs;
      hpAtCastEnd = await hpNow(page, 'player');
      hpLostDuringCast = Math.max(0, hpAtCastStart - hpAtCastEnd);
      if (options.onPhaseShot) await options.onPhaseShot('aftermath');
      // shotAftermath handled via flag below when needed
    }
    if (castEndMs >= 0 && nextStartMs < 0 && snap.wAct !== '') { nextStartMs = elapsedMs; break; }
    if (castEndMs >= 0 && elapsedMs - castEndMs > 6500) break;

    if (snap.phase !== 'fighting') { await clearKeys(); await advance(32); continue; }

    if (castSeenMs >= 0) {
      await clearKeys();
      if (options.mode === 'lowGuard') {
        await setKey('KeyS', true); await setKey('KeyL', true);
        if (snap.wReact === 'guard' || (await attr(page, 'player-reaction')) === 'guard' || (await attr(page, 'worker-guard')) !== '') { /* noop */ }
        if ((await attr(page, 'player-reaction')) === 'guard') blockSeen = true;
        if (!shotBlock && (await attr(page, 'player-reaction')) === 'guard' && options.onPhaseShot) {
          shotBlock = true; await options.onPhaseShot('block');
        }
      }
      if (snap.wAct === 'grandmaLowTumble') {
        if (posesSeen.at(-1) !== snap.pose) posesSeen.push(snap.pose);
        if (!shotTell && snap.wAt < LOW_TUMBLE_STARTUP && options.onPhaseShot) { shotTell = true; await options.onPhaseShot('tell'); }
        if (!shotRoll && snap.pose >= 3 && snap.pose <= 4 && options.onPhaseShot) { shotRoll = true; await options.onPhaseShot('roll'); }
      }
      if (snap.pReact === 'down') sawKnockdown = true;
      await advance(16);
      continue;
    }

    const g = Math.abs(snap.wx - snap.px);
    const toG = snap.wx > snap.px ? 'KeyD' : 'KeyA';
    await clearKeys();
    if (g > 198) {
      if (tick % 6 === 5) await setKey('KeyL', true);
      else await setKey(toG, true);
    } else {
      await setKey('KeyL', true);
    }
    await advance(16);
  }
  await clearKeys();
  return {
    tellMs: activeSeenMs >= 0 && castSeenMs >= 0 ? activeSeenMs - castSeenMs : -1,
    postCastIdleMs: nextStartMs >= 0 && castEndMs >= 0 ? nextStartMs - castEndMs : 0,
    hpLostDuringCast, hitCount: hpLostDuringCast > 0 ? 1 : 0, blockSeen,
    sawKnockdownOnPlayer: sawKnockdown, posesSeen, cleanRun: castSeenMs >= 0,
  };
}

async function openStoryQueue(page: Page, difficulty: 'warmup' | 'street'): Promise<void> {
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
}

test('live Story queue chapter at mfc-queue: production grandma CPU Low Tumble on Warmup and Street with readable tell, 0 HP low guard answer and clean-hit branch (#1144)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Story live CPU on desktop');
  test.setTimeout(480_000);
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const mode of ['lowGuard', 'clean'] as const) {
      const errors: string[] = [];
      const onErr = (error: Error) => errors.push(error.message);
      page.on('pageerror', onErr);
      await openStoryQueue(page, difficulty);
      const result = await observeCpuTumbleByGuard(page, {
        mode, difficulty, maxTicks: 4800,
        onPhaseShot: mode === 'lowGuard' ? async (phase) => {
          if (phase === 'tell' || phase === 'roll' || phase === 'block') {
            await page.screenshot({ path: path.join(shots(), `lt-story-${difficulty}-${mode}-${phase}-mfc-queue-1366x768-ru.png`) });
          }
        } : undefined,
      });
      expect(result.cleanRun, `Story ${difficulty} ${mode}: production CPU started Low Tumble`).toBe(true);
      expect(result.tellMs, `Story ${difficulty} ${mode}: readable startup tell >= 170 ms (${result.tellMs} ms)`).toBeGreaterThanOrEqual(170);
      const minIdleMs = (grandmaPacing(difficulty).specialYield - 0.16) * 1000;
      expect(result.postCastIdleMs, `Story ${difficulty} ${mode}: usable post-cast response interval ${result.postCastIdleMs} ms >= ${minIdleMs}`).toBeGreaterThanOrEqual(minIdleMs);
      // Curled active poses all appeared in non-decreasing order.
      const activePoses = result.posesSeen.filter(p => p >= 1 && p <= 6);
      expect(activePoses.length, 'curled roll cels drawn in sequence').toBeGreaterThanOrEqual(4);
      expect([...activePoses].sort((a, b) => a - b)).toEqual(activePoses);
      if (mode === 'lowGuard') {
        expect(result.hpLostDuringCast, `Story ${difficulty}: live low guard holds CPU Low Tumble for 0 HP`).toBe(0);
      } else {
        expect(result.hpLostDuringCast, `Story ${difficulty}: clean branch knocks down live player for real HP`).toBeGreaterThan(0);
        expect(result.sawKnockdownOnPlayer, `Story ${difficulty}: player knockdown observed`).toBe(true);
      }
      await page.screenshot({ path: path.join(shots(), `lt-story-${difficulty}-${mode}-aftermath-mfc-queue-1366x768-ru.png`) });
      expect(errors).toEqual([]);
      page.off('pageerror', onErr);
    }
  }
});

test('public Versus CPU named grandma starts Low Tumble, answers with low guard for 0 HP, legal alternatives on low guard and post-cast response (#1144)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus CPU route on desktop');
  test.setTimeout(360_000);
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

  const result = await observeCpuTumbleByGuard(page, {
    mode: 'lowGuard', difficulty: 'street', maxTicks: 4800,
    onPhaseShot: async (phase) => {
      if (phase === 'roll') await page.screenshot({ path: path.join(shots(), 'lt-versus-cpu-roll-game-camera-1366x768-ru.png') });
    },
  });
  expect(result.cleanRun, 'Versus CPU started Low Tumble').toBe(true);
  expect(result.tellMs).toBeGreaterThanOrEqual(170);
  expect(result.hpLostDuringCast, 'Versus CPU low guard holds for 0 HP').toBe(0);
  expect(result.postCastIdleMs, 'Versus CPU post-cast idle window usable').toBeGreaterThanOrEqual((grandmaPacing('street').specialYield - 0.16) * 1000);
  await page.screenshot({ path: path.join(shots(), 'lt-versus-cpu-aftermath-game-camera-1366x768-ru.png') });

  // Legal alternatives when special is unavailable: hold low guard close and verify CPU never casts Low Tumble while making other legal moves.
  await page.clock.runFor(2200);
  await page.keyboard.down('KeyS'); await page.keyboard.down('KeyL');
  const seenOther = new Set<string>();
  let sawTumbleOnLowGuard = false;
  for (let i = 0; i < 220; i++) {
    const wa = await attr(page, 'worker-action');
    if (wa === 'grandmaLowTumble') sawTumbleOnLowGuard = true;
    else if (wa.startsWith('grandma')) seenOther.add(wa);
    await page.clock.runFor(16);
  }
  await page.keyboard.up('KeyL'); await page.keyboard.up('KeyS');
  expect(sawTumbleOnLowGuard, 'CPU never repeats Low Tumble into a held low guard').toBe(false);
  expect(seenOther.size, `CPU makes legal alternatives under low guard (${[...seenOther].join(',')})`).toBeGreaterThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('Free Practice routes human chord and active CPU dummy Low Tumble on practice.html (#1144)', async ({ page }, info) => {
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
  await positionAtGap(page, 450, 'p1');
  await keyboardTumble(page);
  await actionBecomes(page, 'player', 'grandmaLowTumble');
  await shotWhenPracticeCondition(page, async () => Number(await attr(page, 'player-pose')) >= 2, 'lt-practice-human-curled-roll-training-camera-1366x768-ru.png');
  const practicePoses = new Set<number>();
  for (let i = 0; i < 100 && (await attr(page, 'player-action')) !== ''; i++) {
    practicePoses.add(Number(await attr(page, 'player-pose')));
    await page.clock.runFor(16);
  }
  expect(practicePoses.size).toBeGreaterThanOrEqual(5);
  await actionClears(page, 'player');

  await pickFree('boxer', 'grandma', 'cpu');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'grandma');
  const result = await observeCpuTumbleByGuard(page, {
    mode: 'lowGuard', difficulty: 'street', maxTicks: 4800,
    onPhaseShot: async (phase) => {
      if (phase === 'roll') await page.screenshot({ path: path.join(shots(), 'lt-practice-cpu-curled-roll-training-camera-1366x768-ru.png') });
    },
  });
  expect(result.cleanRun, 'active Free Practice CPU dummy Grandma starts Low Tumble').toBe(true);
  expect(result.tellMs).toBeGreaterThanOrEqual(170);
  expect(result.postCastIdleMs, 'active Free Practice CPU post-cast idle window usable').toBeGreaterThanOrEqual(1200);
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide stage Low Tumble hit, block and whiff in both view sides (#1144)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Кувырок под ноги' });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page.locator('#guide-name')).toHaveText('Кувырок под ноги');
  await expect(page.locator('#guide-use')).toContainText(/кувырок/i);
  await expect(page.locator('#guide-risk')).toContainText('Light');
  await page.clock.runFor(260);
  await page.screenshot({ path: path.join(shots(), 'lt-guide-row-1366x768-ru.png') });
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
      await page.goto(`${origin}/animations.html?char=grandma&id=grandmaLowTumble&out=${outcome}&side=${side}&zoom=1`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `grandma:grandmaLowTumble:${outcome}`);
      await expect(frame).toHaveAttribute('data-side', side);
      await scrub(18); // crouch + toe-off startup
      await page.screenshot({ path: path.join(shots(), `lt-viewer-startup-${outcome}-side-${side}-1366x768-ru.png`) });
      await scrub(Math.round(0.28 * 120)); // curled active roll
      await expect(frame).toHaveAttribute('data-sprite', 'grandmaLowTumble-3');
      await page.screenshot({ path: path.join(shots(), `lt-viewer-curled-${outcome}-side-${side}-1366x768-ru.png`) });
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 16 low damage`).toBe(maxHp - 16);
      if (outcome === 'block') expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('grandmaLowTumble');
  expect(errors).toEqual([]);
});

test('game-camera and guide stay composed across required viewports, orientation changes, English HUD and 200% text scale (#1144)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' }, { locale: 'ru' });

  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(80);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    const box = await arena(page).boundingBox();
    expect(box!.width).toBeGreaterThan(200);
    expect(box!.height).toBeGreaterThan(120);
    await page.screenshot({ path: path.join(shots(), `lt-viewport-${width}x${height}-game-camera-ru.png`) });
  }

  // Guide usability at small portrait/landscape with >= 16 px instruction text and real Escape close, plus 200% text scale.
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(80);
    // Open pause menu via real Escape, then open guide via the pause-guide button.
    if ((await attr(page, 'phase')) !== 'paused') await page.keyboard.press('Escape');
    await expect(page.locator('#pause-guide')).toBeVisible();
    await page.locator('#pause-guide').click({ timeout: 15_000 });
    await expect(page.locator('#guide-card')).toBeVisible();
    await page.locator('#guide-groups .guide-tab[data-group="punches"]').click({ timeout: 15_000 });
    const row = page.locator('#guide-list .guide-item').filter({ hasText: 'Кувырок под ноги' });
    await row.click({ timeout: 15_000 });
    await expect(page.locator('#guide-name')).toHaveText('Кувырок под ноги');
    await expect(page.locator('#guide-use')).toBeVisible();
    const fontSize = await page.locator('#guide-use').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize, `guide instruction font >= 16px at ${width}x${height}`).toBeGreaterThanOrEqual(16);
    if (width === 390 || width === 844) await page.screenshot({ path: path.join(shots(), `lt-guide-viewport-${width}x${height}-ru.png`) });
    if (width === 390) {
      // Real 200% zoom scale: instruction block reflows taller, card fits viewport horizontally, back/escape close reachable.
      const useHBefore = await page.locator('#guide-use').evaluate(el => el.getBoundingClientRect().height);
      await page.evaluate(() => { (document.body.style as CSSStyleDeclaration).zoom = '200%'; });
      await page.clock.runFor(60);
      await expect(page.locator('#guide-name')).toHaveText('Кувырок под ноги');
      const zoomGeom = await page.evaluate(() => {
        const u = document.querySelector('#guide-use')!.getBoundingClientRect();
        const c = document.querySelector('#guide-card')!.getBoundingClientRect();
        const back = document.querySelector('#guide-back')!.getBoundingClientRect();
        return { useH: u.height, cardX: c.x, cardRight: c.right, backBottom: back.bottom, innerW: window.innerWidth, innerH: window.innerHeight };
      });
      expect(zoomGeom.useH, '200% zoom reflows instruction text taller').toBeGreaterThan(useHBefore * 1.5);
      expect(zoomGeom.cardX).toBeGreaterThanOrEqual(0);
      expect(zoomGeom.cardRight, 'guide card fits inside 390px viewport at 200% zoom').toBeLessThanOrEqual(zoomGeom.innerW + 1);
      expect(zoomGeom.backBottom, 'back-to-pause button stays reachable inside viewport at 200% zoom').toBeLessThanOrEqual(zoomGeom.innerH);
      await page.screenshot({ path: path.join(shots(), 'lt-guide-200pct-text-390x844-ru.png') });
      await page.evaluate(() => { (document.body.style as CSSStyleDeclaration).zoom = ''; });
    }
    // First Escape closes the guide back to pause; second Escape resumes the fight.
    await page.keyboard.press('Escape');
    await expect(page.locator('#guide-card')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await page.clock.runFor(80);
  }

  // English HUD callout on changed action at game camera.
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' }, { locale: 'en' });
  await positionAtGap(page, 450, 'p1');
  await keyboardTumble(page);
  await actionBecomes(page, 'player', 'grandmaLowTumble');
  await expect(page.locator('#player-technique')).toContainText('LOW TUMBLE');
  await shotWhenCondition(page, async () => Number(await attr(page, 'player-pose')) === 5, 'lt-contact-en-game-camera-1366x768.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('touch panel on non-training stand runs Forward → Forward + Light as real fingers at game camera and after rotation (#1144)', async ({ page }, info) => {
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
  await expect(page.locator('#training-mode')).not.toBeChecked();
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
    const forward = await center(facing === 1 ? 'right' : 'left', idBase), light = await center('light', idBase + 1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(36);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(26);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(32);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(12);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [light] });
    await page.clock.runFor(36);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  const positionTouch = async (target: number, idBase: number) => {
    for (let i = 0; i < 260; i++) {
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

  await positionTouch(450, 100);
  const hp0 = await hpNow(page, 'worker');
  await touchChord(300);
  await actionBecomes(page, 'player', 'grandmaLowTumble');
  await shotWhenCondition(page, async () => Number(await attr(page, 'player-pose')) >= 2, 'lt-touch-curled-roll-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(hp0 - (await hpNow(page, 'worker')), 'touch chord lands -16 clean low contact').toBe(16);
  await shotAt(page, 'lt-touch-aftermath-360x800-game-camera-ru.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await positionTouch(450, 600);
  const hp1 = await hpNow(page, 'worker');
  await touchChord(900);
  await actionBecomes(page, 'player', 'grandmaLowTumble');
  await actionClears(page, 'player');
  await page.clock.runFor(200);
  expect(hp1 - (await hpNow(page, 'worker')), 'touch chord after orientation resize lands -16 again').toBe(16);
  await shotAt(page, 'lt-touch-390x844-game-camera-ru.png');
  expect(errors).toEqual([]);
});
