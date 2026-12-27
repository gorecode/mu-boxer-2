import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { grandmaPacing } from '../src/fight/grandma-brain.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Grandma's Umbrella Flight (#1143): the pinned specials-v2 four-pose clip and
 * shared open/closed props on the real hosts at the game camera — keyboard,
 * API-emulated pad and real CDP touch relative Forward → Back + Rear Kick in
 * both seats and bearings; visible startup, bounded steering across the rival
 * with the floor shadow, early release vs full timeout, wall landings, no
 * contact damage, facing update and Ticket No. 111 follow-up; interruption,
 * denied input and preserved priorities; Animation Viewer (whiff-only honest
 * staging) and pause guide; required viewports, rotation, English HUD and 200%
 * zoom; the named production `grandma` CPU live in Story `mfc-queue` on both
 * profiles, public Versus CPU and active Free Practice; and a real exported
 * training moment restored mid-steering.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1143');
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

async function settleNeutral(page: Page, ms = 300): Promise<void> {
  await page.clock.runFor(ms);
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 10): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 260; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(60);
      if (Math.abs(await gap(page) - target) <= tolerance + 6) {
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

function seatKeys(seat: 'p1' | 'p2', facing: 1 | -1): { forward: string; back: string; up: string; down: string; light: string; heavy: string; rearKick: string; guard: string } {
  if (seat === 'p1') return {
    forward: facing === 1 ? 'KeyD' : 'KeyA', back: facing === 1 ? 'KeyA' : 'KeyD',
    up: 'KeyW', down: 'KeyS', light: 'KeyJ', heavy: 'KeyK', rearKick: 'KeyM', guard: 'KeyL',
  };
  return {
    forward: facing === 1 ? 'ArrowRight' : 'ArrowLeft', back: facing === 1 ? 'ArrowLeft' : 'ArrowRight',
    up: 'ArrowUp', down: 'ArrowDown', light: 'Digit1', heavy: 'Digit2', rearKick: 'Digit4', guard: 'Digit5',
  };
}

/** Real keyboard relative Forward → Back + Rear Kick. Holds the kick button when asked. */
async function keyboardFlightStart(page: Page, seat: 'p1' | 'p2' = 'p1', options: { holdRearKick?: boolean } = {}): Promise<{ keys: ReturnType<typeof seatKeys> }> {
  const keys = seatKeys(seat, await seatFacing(page, seat));
  await tap(page, keys.forward, 40, 30);
  await tap(page, keys.back, 40, 20);
  await page.keyboard.down(keys.rearKick);
  await page.clock.runFor(30);
  if (options.holdRearKick === false) await page.keyboard.up(keys.rearKick);
  return { keys };
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 110; i++) {
    if ((await attr(page, `${seat}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 300 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function waitWhen(page: Page, predicate: () => Promise<boolean>, label: string, maxSteps = 800): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) return;
    await page.clock.runFor(8);
  }
  throw new Error(`condition never held: ${label}`);
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 900): Promise<void> {
  await waitWhen(page, predicate, `screenshot ${file}`, maxSteps);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots(), file) });
}

async function shot(page: Page, name: string): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots(), name) });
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
  for (let i = 0; i < 200; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

test.beforeAll(() => {
});

test('non-training stand: P1 Grandma keyboard chord opens the umbrella, steers high across Boxer to the right wall with visible shadow, lands, and follows with Ticket No. 111 (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and game-camera evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  expect(await attr(page, 'player-umbrella')).toBe('');
  expect(await attr(page, 'player-flight')).toBe('');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  await positionAtGap(page, 320, 'p1');
  const hp0 = await hpNow(page, 'worker');
  const boxerX = Number(await attr(page, 'worker-x'));
  expect(boxerX, 'Boxer stands ahead of Grandma').toBeGreaterThan(Number(await attr(page, 'player-x')));

  const { keys } = await keyboardFlightStart(page, 'p1', { holdRearKick: true });
  await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
  await expect(page.locator('#player-technique')).toContainText('ПЕРЕЛЁТ НА ЗОНТЕ');
  expect(await attr(page, 'player-umbrella'), 'open canopy appears above her head before lift-off').toBe('open@0:1');
  expect(await attr(page, 'player-flight')).toMatch(/^startup:/);
  await shot(page, 'flight-startup-open-above-head-1366x768-ru.png');

  // Hold Rear Kick + right + up: climb over the grounded Boxer with no contact.
  await page.keyboard.down(keys.forward);
  await page.keyboard.down(keys.up);
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('steering:1:'), 'steering window opens');
  await expect(arena(page)).toHaveAttribute('data-player-umbrella', 'open@-10:1');
  await waitWhen(page, async () => Number(await attr(page, 'player-x')) > Number(await attr(page, 'worker-x')) + 25, 'Grandma crosses over Boxer');
  expect(await attr(page, 'player-facing'), 'facing flips to the rival behind her').toBe('-1');
  expect(await hpNow(page, 'worker'), 'airborne crossing deals no contact damage').toBe(hp0);
  expect(await attr(page, 'worker-reaction')).toBe('');
  expect(await attr(page, 'player-umbrella-slot'), 'the owned umbrella stays held in hand').toBe('held');
  expect(await attr(page, 'player-flight')).toMatch(/^steering:1:/);
  await shot(page, 'flight-steering-high-over-rival-shadow-1366x768-ru.png');

  // Reach the legal right wall at the altitude ceiling, then release to descend there.
  await waitWhen(page, async () => Number(await attr(page, 'player-x')) >= combatData.arena.maxX - 0.1, 'right arena wall reached');
  const wallX = Number(await attr(page, 'player-x'));
  const peakY = Number(await attr(page, 'player-y'));
  expect(wallX).toBeCloseTo(combatData.arena.maxX, 1);
  expect(peakY, 'climb stays inside the declared ceiling').toBeLessThanOrEqual(combatData.umbrellaFlight.ceiling + 0.1);
  expect(peakY, 'flight reaches a high altitude band').toBeGreaterThan(100);
  await page.keyboard.up(keys.rearKick);
  await page.keyboard.up(keys.forward);
  await page.keyboard.up(keys.up);
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('descending:1:'), 'release starts early descent');
  const descentX = Number(await attr(page, 'player-x'));
  expect(descentX).toBeCloseTo(wallX, 1);
  await shotWhen(page, async () => { const y = Number(await attr(page, 'player-y')); return y > 80 && y < peakY; }, 'flight-descent-shadow-1366x768-ru.png');
  expect(Number(await attr(page, 'player-x')), 'descent keeps the horizontal destination').toBeCloseTo(descentX, 1);
  await waitWhen(page, async () => Number(await attr(page, 'player-y')) === 0 && (await attr(page, 'player-action')) === 'grandmaUmbrellaFlight', 'touchdown landing pose');
  await shot(page, 'flight-landing-open-right-wall-1366x768-ru.png');
  await waitWhen(page, async () => (await attr(page, 'player-umbrella')) === 'closed@48:1', 'fold-away closed umbrella');
  await shot(page, 'flight-fold-recovery-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-umbrella')).toBe('');
  expect(await attr(page, 'player-flight')).toBe('');
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(Number(await attr(page, 'player-x'))).toBeCloseTo(wallX, 1);
  expect(await attr(page, 'player-facing'), 'landed behind the rival facing them').toBe('-1');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  expect(await hpNow(page, 'worker'), 'whole flight deals no damage').toBe(hp0);

  // Return of control: Boxer stands within Ticket range facing left, so Back → Forward + Light fires toward them.
  expect(await gap(page)).toBeGreaterThanOrEqual(180);
  expect(await attr(page, 'player-facing')).toBe('-1');
  await tap(page, 'KeyD', 35, 25);
  await tap(page, 'KeyA', 35, 20);
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'grandmaTicket');
  expect(await attr(page, 'player-facing'), 'Ticket cast keeps the corrected facing').toBe('-1');
  for (let i = 0; i < 240 && await hpNow(page, 'worker') === hp0; i++) await page.clock.runFor(12);
  expect(await hpNow(page, 'worker'), 'Ticket No. 111 follow-up hits for its 6 damage').toBe(hp0 - 6);
  await shot(page, 'flight-ticket-followup-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('non-training stand: neutral timeout lands at the same spot, left-wall low steering stays in bounds, priorities and denied input stay intact (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard contracts');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });

  // Neutral quick tap: full bounded airtime at the same horizontal destination, no contact.
  await positionAtGap(page, 520, 'p1');
  const hpNeutral = await hpNow(page, 'worker');
  const neutralStartMs = Date.now();
  let flightStartStep = 0;
  await keyboardFlightStart(page, 'p1', { holdRearKick: false });
  await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
  flightStartStep = Number(await attr(page, 'player-action-time'));
  const neutralX = Number(await attr(page, 'player-x'));
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('steering:0:'), 'quick tap never arms early release');
  // Count simulated clock time at 16 ms per sample through the remaining flight.
  let neutralMs = 0;
  while ((await attr(page, 'player-action')) === 'grandmaUmbrellaFlight' && neutralMs < 4000) {
    await page.clock.runFor(16);
    neutralMs += 16;
  }
  expect(neutralMs, 'quick tap keeps the full bounded airtime (well past early release)').toBeGreaterThan(1400);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(Number(await attr(page, 'player-x'))).toBeCloseTo(neutralX, 1);
  expect(await hpNow(page, 'worker')).toBe(hpNeutral);
  expect(flightStartStep).toBeLessThan(0.05);
  void neutralStartMs;

  // Left wall and low altitude band: hold Left + Down through steering, release at the wall.
  await positionAtGap(page, 600, 'p1');
  await keyboardFlightStart(page, 'p1', { holdRearKick: true });
  await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
  await page.keyboard.down('KeyA');
  await page.keyboard.down('KeyS');
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('steering:1:'), 'left-wall steering opens');
  await waitWhen(page, async () => Number(await attr(page, 'player-x')) <= combatData.arena.minX + 0.1, 'left arena wall reached');
  const lowY = Number(await attr(page, 'player-y'));
  expect(Number(await attr(page, 'player-x'))).toBeCloseTo(combatData.arena.minX, 1);
  expect(lowY, 'steering floor stays at or above the declared minimum').toBeGreaterThanOrEqual(combatData.umbrellaFlight.floorAltitude - 0.5);
  expect(lowY).toBeLessThan(combatData.umbrellaFlight.liftoffAltitude);
  await page.keyboard.up('KeyM'); await page.keyboard.up('KeyA'); await page.keyboard.up('KeyS');
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('descending:1:'), 'left-wall release descends');
  await waitWhen(page, async () => Number(await attr(page, 'player-y')) === 0 && (await attr(page, 'player-action')) === 'grandmaUmbrellaFlight', 'left-wall touchdown');
  await shotWhen(page, async () => (await attr(page, 'player-umbrella')) === 'closed@48:1', 'left-wall fold recovery', 200).catch(async () => {
    await shot(page, 'flight-left-wall-low-landing-1366x768-ru.png');
  });
  await actionClears(page, 'player');
  expect(Number(await attr(page, 'player-x'))).toBeCloseTo(combatData.arena.minX, 1);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(await attr(page, 'player-umbrella')).toBe('');

  // Denied held guard refuses the chord without starting anything.
  await page.keyboard.down('KeyL');
  await page.clock.runFor(60);
  await keyboardFlightStart(page, 'p1', { holdRearKick: true });
  await page.clock.runFor(100);
  expect(await attr(page, 'player-action')).not.toBe('grandmaUmbrellaFlight');
  await page.keyboard.up('KeyM');
  await page.keyboard.up('KeyL');
  await page.clock.runFor(100);

  // Down + Rear Kick keeps the low sweep; plain Rear Kick keeps the boot.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(30);
  await page.keyboard.down('KeyM'); await page.clock.runFor(30); await page.keyboard.up('KeyM');
  await actionBecomes(page, 'player', 'grandmaLowSweep');
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  await page.keyboard.down('KeyM'); await page.clock.runFor(30); await page.keyboard.up('KeyM');
  await actionBecomes(page, 'player', 'grandmaBoot');
  await actionClears(page, 'player');

  // Existing Forward → Back + Light (Pop), Forward → Back + Heavy (Stool), Back → Forward + Light (Ticket)
  // and Forward → Forward + Heavy (Queue) keep their rights.
  for (const [sequence, expected] of [
    [['KeyD', 'KeyA', 'KeyJ'], 'grandmaUmbrellaPop'],
    [['KeyD', 'KeyA', 'KeyK'], 'grandmaStoolBackflip'],
    [['KeyA', 'KeyD', 'KeyJ'], 'grandmaTicket'],
    [['KeyD', 'KeyD', 'KeyK'], 'grandmaQueue'],
  ] as const) {
    for (const key of sequence.slice(0, 2)) await tap(page, key, 40, 25);
    await page.keyboard.down(sequence[2]); await page.clock.runFor(30); await page.keyboard.up(sequence[2]);
    await actionBecomes(page, 'player', expected);
    await actionClears(page, 'player');
  }
  expect(errors).toEqual([]);
});

test('public Versus two-human P2 Grandma facing left crosses over P1 Boxer to the left wall, lands facing right, follows with Ticket, is interrupted in startup and returns control (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public two-human Versus keyboard routes');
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
  await positionAtGap(page, 320, 'p2');
  const hpPlayer0 = await hpNow(page, 'player');
  const boxerX0 = Number(await attr(page, 'player-x'));

  const { keys } = await keyboardFlightStart(page, 'p2', { holdRearKick: true });
  await actionBecomes(page, 'worker', 'grandmaUmbrellaFlight');
  await page.keyboard.down(keys.forward); // ArrowLeft, away from Boxer toward the left wall
  await page.keyboard.down(keys.up);
  await waitWhen(page, async () => (await attr(page, 'worker-flight')).startsWith('steering:1:'), 'P2 steering opens');
  await waitWhen(page, async () => Number(await attr(page, 'worker-x')) < boxerX0 - 25, 'P2 Grandma crosses over P1 Boxer');
  expect(await attr(page, 'worker-facing'), 'P2 faces the rival behind her to the right').toBe('1');
  expect(await hpNow(page, 'player'), 'crossing never damages P1').toBe(hpPlayer0);
  expect(await attr(page, 'player-reaction')).toBe('');
  await shot(page, 'flight-versus-p2-facing-left-crossing-1366x768-ru.png');
  await waitWhen(page, async () => Number(await attr(page, 'worker-x')) <= combatData.arena.minX + 0.1, 'P2 reaches left wall');
  await page.keyboard.up('Digit4'); await page.keyboard.up('ArrowLeft'); await page.keyboard.up('ArrowUp');
  await waitWhen(page, async () => (await attr(page, 'worker-flight')).startsWith('descending:1:'), 'P2 early descent');
  await waitWhen(page, async () => Number(await attr(page, 'worker-y')) === 0 && (await attr(page, 'worker-action')) === 'grandmaUmbrellaFlight', 'P2 touchdown');
  await shot(page, 'flight-versus-p2-landing-open-1366x768-ru.png');
  await actionClears(page, 'worker');
  expect(await attr(page, 'worker-facing'), 'landed facing the rival to her right').toBe('1');
  expect(await attr(page, 'worker-umbrella')).toBe('');
  expect(await attr(page, 'worker-flight')).toBe('');
  expect(await attr(page, 'worker-umbrella-slot')).toBe('held');
  expect(await hpNow(page, 'player')).toBe(hpPlayer0);

  // Correct facing enables the ranged follow-up: Back ← → Forward → + Light facing right.
  expect(await gap(page)).toBeGreaterThanOrEqual(180);
  expect(await seatFacing(page, 'p2')).toBe(1);
  await tap(page, 'ArrowLeft', 35, 25);
  await tap(page, 'ArrowRight', 35, 20);
  await page.keyboard.down('Digit1'); await page.clock.runFor(30); await page.keyboard.up('Digit1');
  await actionBecomes(page, 'worker', 'grandmaTicket');
  for (let i = 0; i < 240 && await hpNow(page, 'player') === hpPlayer0; i++) await page.clock.runFor(12);
  expect(await hpNow(page, 'player'), 'P2 Ticket follow-up hits P1 for 6').toBe(hpPlayer0 - 6);
  await shot(page, 'flight-versus-p2-ticket-followup-1366x768-ru.png');
  await actionClears(page, 'worker');

  // Startup interruption: P1 Boxer's light breaks P2 flight windup and clears prop, flight and altitude.
  await positionAtGap(page, 150, 'p2');
  await settleNeutral(page, 200);
  const hpInterrupt = await hpNow(page, 'player');
  await keyboardFlightStart(page, 'p2', { holdRearKick: true });
  await actionBecomes(page, 'worker', 'grandmaUmbrellaFlight');
  let interrupted = false;
  for (let i = 0; i < 80 && !interrupted; i++) {
    await page.keyboard.down('KeyJ');
    await page.clock.runFor(24);
    await page.keyboard.up('KeyJ');
    await page.clock.runFor(24);
    interrupted = (await attr(page, 'worker-action')) === '';
  }
  expect(interrupted, 'P1 light interrupts the flight startup').toBe(true);
  await page.keyboard.up('Digit4');
  expect(await attr(page, 'worker-umbrella')).toBe('');
  expect(await attr(page, 'worker-flight')).toBe('');
  expect(await attr(page, 'worker-umbrella-slot')).toBe('held');
  for (let i = 0; i < 120 && Number(await attr(page, 'worker-y')) > 0; i++) await page.clock.runFor(16);
  expect(Number(await attr(page, 'worker-y')), 'the interrupted body falls cleanly back to the floor').toBe(0);
  expect(await hpNow(page, 'player'), 'interrupted startup never lands').toBe(hpInterrupt);
  await page.clock.runFor(700);
  await shot(page, 'flight-versus-interrupted-1366x768-ru.png');
  await settleNeutral(page, 500);
  await keyboardFlightStart(page, 'p2', { holdRearKick: false });
  await actionBecomes(page, 'worker', 'grandmaUmbrellaFlight');
  await actionClears(page, 'worker');
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Umbrella Flight, stage the whiff-only preview in both facings, and preserve the close umbrella priority (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Перелёт на зонте' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('M');
  await expect(row).toContainText('→ › ← + M');
  await row.click();
  await expect(page.locator('#guide-name')).toHaveText('Перелёт на зонте');
  await expect(page.locator('#guide-use')).toContainText('зонт');
  await expect(page.locator('#guide-risk')).toContainText('Rear Kick');
  await page.clock.runFor(260);
  await page.screenshot({ path: path.join(shots(), 'flight-guide-entry-1366x768-ru.png') });
  await page.keyboard.press('Escape');
  await page.clock.resume();

  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');
  for (const side of ['1', '-1']) {
    await page.goto(`${origin}/animations.html?char=grandma&id=grandmaUmbrellaFlight&out=whiff&side=${side}`);
    await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
    await expect(frame).toHaveAttribute('data-scene', 'grandma:grandmaUmbrellaFlight:whiff');
    if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
    const outcomes = await page.locator('#viewer-outcome option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
    expect(outcomes, 'flight deals no damage: only the honest whiff outcome is offered').toEqual(['whiff']);
    await scrub(Math.round(0.6 * 120));
    await expect(frame).toHaveAttribute('data-sprite', 'grandmaUmbrellaFlight-1');
    expect(Number(await frame.getAttribute('data-root-y')), 'viewer draws the airborne altitude').toBeGreaterThan(40);
    await page.screenshot({ path: path.join(shots(), `flight-viewer-whiff-side-${side}-1366x768-ru.png`) });
    const total = Number(await frame.getAttribute('data-total'));
    await scrub(total - 2);
    const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
    expect(Number(await frame.getAttribute('data-target-hp')), 'viewer flight leaves target HP untouched').toBe(maxHp);
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('grandmaUmbrellaFlight');
  expect(scenes).toContain('grandmaUmbrellaPop');
  expect(errors).toEqual([]);
});

test('Umbrella Flight stays framed across required viewports, rotation, English HUD and 200% zoom (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' }, { locale: 'ru' });
  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await positionAtGap(page, 320, 'p1');
    await keyboardFlightStart(page, 'p1', { holdRearKick: false });
    await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
    await waitWhen(page, async () => (await attr(page, 'player-umbrella')) === 'open@-10:1', 'flight airborne for viewport capture');
    await shot(page, `flight-steer-${width}x${height}-game-camera-ru.png`);
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena canvas box exists`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await actionClears(page, 'player');
    await page.clock.runFor(120);
  }

  // English HUD copy during the flight.
  await page.setViewportSize({ width: 1366, height: 768 });
  const en = await page.context().newPage();
  await en.setViewportSize({ width: 1366, height: 768 });
  en.on('pageerror', error => errors.push(error.message));
  await loadStand(en, { p1: 'grandma', p2: 'boxer' }, { locale: 'en' });
  await positionAtGap(en, 320, 'p1');
  await keyboardFlightStart(en, 'p1', { holdRearKick: false });
  await actionBecomes(en, 'player', 'grandmaUmbrellaFlight');
  await expect(en.locator('#player-technique')).toContainText('UMBRELLA FLIGHT');
  await waitWhen(en, async () => (await attr(en, 'player-umbrella')) === 'open@-10:1', 'English flight airborne');
  await expect(en.locator('#arena')).toHaveAttribute('data-camera', 'on');
  await en.screenshot({ path: path.join(shots(), 'flight-steer-game-camera-1366x768-en.png') });
  await en.close();

  // 200% browser zoom equivalent of the desktop capture.
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await waitPhase(page, 'fighting');
  await arena(page).focus();
  await positionAtGap(page, 320, 'p1');
  await keyboardFlightStart(page, 'p1', { holdRearKick: false });
  await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
  await waitWhen(page, async () => (await attr(page, 'player-umbrella')) === 'open@-10:1', '200% zoom flight airborne');
  await shot(page, 'flight-steer-683x384-200pct-zoom-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('mobile touch panel runs Forward → Back + Rear Kick with real fingers at the game camera, steers over Boxer and repeats after rotation (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(240_000);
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
  await positionAtGap(page, 320, 'p1');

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
    const facing = Number(await attr(page, 'player-facing'));
    const forward = await center(facing === -1 ? 'left' : 'right', idBase);
    const back = await center(facing === -1 ? 'right' : 'left', idBase + 1);
    const kick = await center('rearKick', idBase + 2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [back] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [kick] });
    await page.clock.runFor(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  const hp0 = await hpNow(page, 'worker');
  await touchChord(300);
  await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
  // Steer over the rival with a real held right finger; the kick tap kept the full airtime.
  const right = await center('right', 400);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right] });
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('steering:0:'), 'touch full steering opens');
  await waitWhen(page, async () => Number(await attr(page, 'player-x')) > Number(await attr(page, 'worker-x')) + 15, 'touch flight crosses rival');
  expect(await attr(page, 'player-facing')).toBe('-1');
  expect(await hpNow(page, 'worker'), 'touch flight deals no damage').toBe(hp0);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await shot(page, 'flight-touch-crossing-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(hp0);

  // Rotate/resize the already-open touch screen to 390×844 and repeat with fresh fingers.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await settleNeutral(page, 250);
  await touchChord(600);
  await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
  await waitWhen(page, async () => (await attr(page, 'player-umbrella')) === 'open@-10:1', 'rotated touch flight airborne');
  await shot(page, 'flight-touch-airborne-390x844-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('API-emulated standard pad Forward → Back + Rear Kick holds through lift-off, releases early while steering over Boxer, and lands cleanly (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'emulated pad route on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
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
  await positionAtGap(page, 320, 'p1');
  const hp0 = await hpNow(page, 'worker');
  // D-pad right (15) forward, D-pad left (14) back, held Rear Kick (3).
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(40);
  await padButton(14, true); await page.clock.runFor(40); await padButton(14, false); await page.clock.runFor(20);
  await padButton(3, true); await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
  // Hold D-pad up (12) and right (15) while Rear Kick stays held.
  await padButton(12, true); await padButton(15, true);
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('steering:1:'), 'pad steering opens');
  await waitWhen(page, async () => Number(await attr(page, 'player-x')) > Number(await attr(page, 'worker-x')) + 20, 'pad flight crosses Boxer');
  expect(Number(await attr(page, 'player-y'))).toBeGreaterThan(80);
  expect(await attr(page, 'player-facing')).toBe('-1');
  expect(await hpNow(page, 'worker')).toBe(hp0);
  await shot(page, 'flight-pad-steering-1366x768-ru.png');
  await padButton(3, false);
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('descending:1:'), 'pad release starts descent');
  await padButton(12, false); await padButton(15, false);
  await actionClears(page, 'player');
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(await attr(page, 'player-umbrella')).toBe('');
  expect(await attr(page, 'player-flight')).toBe('');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  expect(await hpNow(page, 'worker')).toBe(hp0);
  expect(errors).toEqual([]);
});

interface CpuFlightResult {
  sawFlight: boolean; flightMs: number; tellMs: number; sawSteering: boolean; sawDescent: boolean; landed: boolean;
  startX: number; endX: number; maxY: number; hpAtFlight: number; hpAfterFlight: number;
  postCastIdleMs: number; playerActionInWindow: boolean; nextActionKind: string; alternatives: string[];
}

/**
 * Drives a live human P1 Boxer with real keyboard keys to pressure the
 * production named `grandma` CPU into her rear wall, then times an advancing
 * advance into the mid-range flight band (580–660 px) as the shared special pause
 * expires so the production policy chooses the relocation on its own.
 * Records the lift-off tell, steering/descent, legal landing point, damage-free
 * window, post-cast idle interval and a real player normal move inside it.
 */
async function observeCpuFlight(page: Page, options: {
  maxTicks?: number;
  onShot?: (stage: 'tell' | 'steer' | 'descent' | 'landing') => Promise<void>;
} = {}): Promise<CpuFlightResult> {
  const keys = new Set<string>();
  let elapsedMs = 0;
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !keys.has(key)) { await page.keyboard.down(key); keys.add(key); }
    if (!down && keys.has(key)) { await page.keyboard.up(key); keys.delete(key); }
  };
  const clearKeys = async (): Promise<void> => { for (const key of [...keys]) await setKey(key, false); };
  const holdKeys = async (...wanted: string[]): Promise<void> => {
    for (const key of [...keys]) if (!wanted.includes(key)) await setKey(key, false);
    for (const key of wanted) await setKey(key, true);
  };
  const advance = async (ms: number): Promise<void> => { await page.clock.runFor(ms); elapsedMs += ms; };


  let flightStartMs = -1, steerMs = -1, castEndMs = -1, nextStartMs = -1;
  let startX = 0, endX = 0, maxY = 0, hpAtFlight = 0, hpAfterFlight = 0;
  let capturedTell = false, capturedSteer = false, capturedDescent = false, capturedLanding = false;
  let triedPlayerAction = false, playerActionInWindow = false, nextActionKind = '';
  const alternatives = new Set<string>();
  let prevWorkerAction = '';
  const maxTicks = options.maxTicks ?? 6500;

  for (let tick = 0; tick < maxTicks; tick++) {
    const snap = await arena(page).evaluate(el => {
      const health = (selector: string) => Number(document.querySelector(selector)?.getAttribute('aria-valuenow') ?? 0);
      return {
        phase: el.dataset.phase ?? '', px: Number(el.dataset.playerX ?? 0), wx: Number(el.dataset.workerX ?? 0),
        pAction: el.dataset.playerAction ?? '', pReaction: el.dataset.playerReaction ?? '',
        pStun: Number(el.dataset.playerStun ?? 0), pStop: Number(el.dataset.playerStop ?? 0), pY: Number(el.dataset.playerY ?? 0),
        pHp: health('#player-health'), wHp: health('#worker-health'),
        wAction: el.dataset.workerAction ?? '', wY: Number(el.dataset.workerY ?? 0),
        wFlight: el.dataset.workerFlight ?? '', wUmbrella: el.dataset.workerUmbrella ?? '',
        wSpecialPause: Number(el.dataset.workerSpecialPause ?? 0), wAttackPause: Number(el.dataset.workerAttackPause ?? 0),
        wFacing: Number(el.dataset.workerFacing ?? 0),
      };
    });
    if (snap.phase !== 'fighting') { await clearKeys(); await advance(40); continue; }
    if (snap.wAction !== '' && snap.wAction !== 'grandmaUmbrellaFlight' && prevWorkerAction !== snap.wAction) {
      if (flightStartMs < 0) alternatives.add(snap.wAction);
      if (castEndMs >= 0 && nextStartMs < 0) {
        nextStartMs = elapsedMs; nextActionKind = snap.wAction;
        if (playerActionInWindow) break;
      }
    }
    prevWorkerAction = snap.wAction;
    if (flightStartMs < 0 && snap.wAction === 'grandmaUmbrellaFlight') {
      flightStartMs = elapsedMs; startX = snap.wx; hpAtFlight = snap.wHp;
      await clearKeys();
    }

    if (flightStartMs >= 0 && castEndMs < 0) {
      if (snap.wAction === 'grandmaUmbrellaFlight') {
        await clearKeys();
        maxY = Math.max(maxY, snap.wY);
        if (!capturedTell && snap.wUmbrella.startsWith('open@') && snap.wFlight.startsWith('startup')) {
          capturedTell = true;
          await options.onShot?.('tell');
        }
        if (steerMs < 0 && snap.wFlight.startsWith('steering')) steerMs = elapsedMs;
        if (!capturedSteer && snap.wFlight.startsWith('steering') && snap.wY > 80) {
          capturedSteer = true;
          await options.onShot?.('steer');
        }
        if (snap.wFlight.startsWith('descending') && snap.wY > 60 && !capturedDescent) {
          capturedDescent = true;
          await options.onShot?.('descent');
        }
        if (!capturedLanding && maxY > 0 && snap.wY === 0) {
          capturedLanding = true;
          await options.onShot?.('landing');
        }
        await advance(16);
        continue;
      }
      castEndMs = elapsedMs; endX = snap.wx; hpAfterFlight = snap.wHp;
    }

    if (castEndMs >= 0) {
      // Start the real player normal near the end of the declared hand-back window so
      // the full idle interval can still be measured before any CPU follow-up.
      if (!triedPlayerAction && snap.wAction === '' && snap.pAction === '' && snap.pReaction === ''
        && snap.pStun <= 0 && snap.pStop <= 0
        && Math.max(snap.wSpecialPause, snap.wAttackPause) <= 0.12) {
        triedPlayerAction = true;
        await clearKeys();
        await setKey('KeyJ', true); await advance(24); await setKey('KeyJ', false);
        continue;
      }
      if (triedPlayerAction && snap.wAction === '' && snap.pAction !== '' && nextStartMs < 0) playerActionInWindow = true;
      if (nextStartMs >= 0) break;
      if (elapsedMs - castEndMs > 6500) break;
      await advance(16);
      continue;
    }

    // Pre-flight staging with real keyboard input: guard her opening cast, burn the shared
    // reuse pause with jumps (an airborne challenger makes the policy plant and hold the gap),
    // then advance so the walk is live when the pause expires inside the 580–660 band.
    const g = Math.abs(snap.wx - snap.px);
    const toWorker = snap.wx > snap.px ? 'KeyD' : 'KeyA';
    const awayWorker = snap.wx > snap.px ? 'KeyA' : 'KeyD';
    const readyPause = Math.max(snap.wSpecialPause, snap.wAttackPause);
    if (snap.wAction !== '') {
      await holdKeys('KeyL');
    } else if (snap.pY > 0) {
      // Airborne: the policy plants; move away in the air only when the gap is still too close
      // (Free Practice marks start near), otherwise hold the staged spacing.
      if (g < 620) await holdKeys(awayWorker);
      else await holdKeys();
    } else if (snap.pAction !== '' || snap.pReaction !== '' || snap.pStun > 0 || snap.pStop > 0) {
      await holdKeys();
    } else {
      const targetPause = Math.max(0.08, Math.min(0.23, (g - 620) / 675));
      if (g < 580) {
        await holdKeys();
        await page.keyboard.down('Space');
        await advance(20);
        await page.keyboard.up('Space');
        continue;
      }
      if (readyPause > targetPause) {
        if (readyPause >= 1.04 + targetPause) {
          await holdKeys();
          await page.keyboard.down('Space');
          await advance(20);
          await page.keyboard.up('Space');
          continue;
        }
        await holdKeys(awayWorker);
      } else {
        await holdKeys(toWorker);
      }
    }
    await advance(20);
  }
  await clearKeys();
  const tellMs = steerMs >= 0 && flightStartMs >= 0 ? steerMs - flightStartMs : -1;
  return {
    sawFlight: flightStartMs >= 0,
    flightMs: castEndMs >= 0 && flightStartMs >= 0 ? castEndMs - flightStartMs : 0,
    tellMs, sawSteering: steerMs >= 0, sawDescent: capturedDescent, landed: capturedLanding,
    startX, endX, maxY, hpAtFlight, hpAfterFlight,
    postCastIdleMs: nextStartMs > 0 && castEndMs > 0 ? nextStartMs - castEndMs : 0,
    playerActionInWindow, nextActionKind, alternatives: [...alternatives],
  };
}

test('live Story queue chapter at mfc-queue: named grandma CPU starts Umbrella Flight on Warmup and Street with readable tell, legal relocation, usable recovery and a live player answer (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Story live CPU keyboard route on desktop');
  test.setTimeout(600_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  for (const difficulty of ['warmup', 'street'] as const) {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.addInitScript(({ diff, p1 }) => {
      localStorage.setItem('mu-boxer.settings', JSON.stringify({
        version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
        dev: { showHitboxes: false, combatCameraEnabled: true },
        controls: { keyboard: { p1 } },
      }));
      localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'queue' }));
    }, { diff: difficulty, p1: P1_KEYS });
    await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
    await page.goto(`${origin}/game.html?renderScale=0.5&lang=ru`);
    await page.clock.pauseAt(new Date('2026-12-24T10:30:00Z'));
    await expect(page.locator('#continue')).toBeVisible({ timeout: 20_000 });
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
    const result = await observeCpuFlight(page, {
      maxTicks: 6500,
      onShot: async stage => {
        await expect(arena(page)).toHaveAttribute('data-camera', 'on');
        await page.screenshot({ path: path.join(shots(), `flight-story-queue-cpu-${difficulty}-${stage}-1366x768-ru.png`) });
      },
    });
    expect(result.sawFlight, `${difficulty}: named production CPU starts Umbrella Flight in mfc-queue`).toBe(true);
    expect(result.tellMs, `${difficulty}: readable lift-off tell before steering (${result.tellMs}ms)`).toBeGreaterThanOrEqual(200);
    expect(result.sawSteering && result.sawDescent && result.landed, `${difficulty}: steering, descent and landing observed`).toBe(true);
    expect(result.maxY, `${difficulty}: CPU climbs above lift-off height`).toBeGreaterThan(100);
    expect(Math.abs(result.endX - result.startX), `${difficulty}: CPU relocates a useful distance`).toBeGreaterThan(250);
    expect(result.endX, `${difficulty}: CPU lands inside the legal arena`).toBeGreaterThanOrEqual(combatData.arena.minX);
    expect(result.endX).toBeLessThanOrEqual(combatData.arena.maxX);
    expect(result.hpAfterFlight, `${difficulty}: flight deals no contact damage`).toBe(result.hpAtFlight);
    const minIdleMs = (grandmaPacing(difficulty).specialYield - 0.16) * 1000;
    expect(result.postCastIdleMs, `${difficulty}: usable recovery interval ${result.postCastIdleMs}ms >= ${minIdleMs}ms`).toBeGreaterThanOrEqual(minIdleMs);
    expect(result.playerActionInWindow, `${difficulty}: live player starts a legal normal move inside the recovery interval`).toBe(true);
    expect(result.nextActionKind, `${difficulty}: CPU takes a legal next action after the recovery interval`).not.toBe('');
    await page.screenshot({ path: path.join(shots(), `flight-story-queue-cpu-${difficulty}-after-1366x768-ru.png`) });
    expect(errors).toEqual([]);
  }
});

test('public Versus CPU named grandma policy starts Umbrella Flight under live keyboard pressure at game camera with tell, relocation and recovery window (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus CPU route on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await openVersusCpu(page);
  const result = await observeCpuFlight(page, {
    maxTicks: 6500,
    onShot: async stage => {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), `flight-versus-cpu-${stage}-1366x768-ru.png`) });
    },
  });
  expect(result.sawFlight, 'named production CPU starts Umbrella Flight in Versus CPU').toBe(true);
  expect(result.tellMs, 'readable lift-off tell').toBeGreaterThanOrEqual(200);
  expect(result.maxY).toBeGreaterThan(100);
  expect(Math.abs(result.endX - result.startX), 'CPU relocates a useful distance').toBeGreaterThan(250);
  expect(result.endX).toBeGreaterThanOrEqual(combatData.arena.minX);
  expect(result.endX).toBeLessThanOrEqual(combatData.arena.maxX);
  expect(result.hpAfterFlight, 'flight deals no contact damage').toBe(result.hpAtFlight);
  const minIdleMs = (grandmaPacing('street').specialYield - 0.16) * 1000;
  expect(result.postCastIdleMs, `Versus CPU recovery window ${result.postCastIdleMs}ms >= ${minIdleMs}ms`).toBeGreaterThanOrEqual(minIdleMs);
  expect(result.playerActionInWindow, 'live player starts a normal move in the post-flight window').toBe(true);
  await page.screenshot({ path: path.join(shots(), 'flight-versus-cpu-after-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('Free Practice routes both the human Grandma Umbrella Flight chord and the active named CPU dummy flight on practice.html (#1143)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Free Practice routes on desktop');
  test.setTimeout(420_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street', camera: false });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.5`);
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
  await positionAtGap(page, 420, 'p1');
  const hp0 = await hpNow(page, 'worker');
  await keyboardFlightStart(page, 'p1', { holdRearKick: true });
  await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyW');
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('steering:1:'), 'Free Practice human steering');
  await waitWhen(page, async () => Number(await attr(page, 'player-y')) > 80, 'Free Practice human airborne');
  await waitWhen(page, async () => Number(await attr(page, 'player-x')) > Number(await attr(page, 'worker-x')) + 15, 'Free Practice human crosses Boxer');
  expect(await attr(page, 'player-facing')).toBe('-1');
  await page.screenshot({ path: path.join(shots(), 'flight-free-practice-human-1366x768-ru.png') });
  await page.keyboard.up('KeyM'); await page.keyboard.up('KeyD'); await page.keyboard.up('KeyW');
  await actionClears(page, 'player');
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(await hpNow(page, 'worker'), 'Free Practice human flight deals no damage').toBe(hp0);

  await pickFree('boxer', 'grandma', 'cpu');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'grandma');
  const result = await observeCpuFlight(page, {
    maxTicks: 6500,
    onShot: async stage => {
      await page.screenshot({ path: path.join(shots(), `flight-free-practice-cpu-${stage}-1366x768-ru.png`) });
    },
  });
  expect(result.sawFlight, 'active Free Practice CPU dummy starts Umbrella Flight').toBe(true);
  expect(result.tellMs, 'Free Practice CPU tell readable').toBeGreaterThanOrEqual(200);
  expect(Math.abs(result.endX - result.startX), 'Free Practice CPU relocates').toBeGreaterThan(250);
  expect(result.endX).toBeGreaterThanOrEqual(combatData.arena.minX);
  expect(result.endX).toBeLessThanOrEqual(combatData.arena.maxX);
  expect(result.hpAfterFlight, 'Free Practice CPU flight deals no damage').toBe(result.hpAtFlight);
  const minIdleMs = (grandmaPacing('street').specialYield - 0.16) * 1000;
  expect(result.postCastIdleMs, `Free Practice recovery interval ${result.postCastIdleMs}ms >= ${minIdleMs}ms`).toBeGreaterThanOrEqual(minIdleMs);
  await page.screenshot({ path: path.join(shots(), 'flight-free-practice-cpu-after-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('real exported training moment mid-flight steering restores and continues the same flight to a clean landing and control return (#1143)', async ({ page }, info) => {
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
  await positionAtGap(page, 420, 'p1');
  await keyboardFlightStart(page, 'p1', { holdRearKick: true });
  await actionBecomes(page, 'player', 'grandmaUmbrellaFlight');
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyW');
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('steering:1:'), 'training steering window');
  await waitWhen(page, async () => Number(await attr(page, 'player-y')) > 80 && Number(await attr(page, 'player-x')) > 700, 'training flight moved');
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const beforeX = Number(await attr(page, 'player-x')), beforeY = Number(await attr(page, 'player-y'));
  expect(await attr(page, 'player-action')).toBe('grandmaUmbrellaFlight');
  expect(await attr(page, 'player-flight')).toMatch(/^steering:1:/);
  expect(await attr(page, 'player-umbrella')).toBe('open@-10:1');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#training-export').click();
  const download = await downloadPromise, pathToMoment = (await download.path())!;
  const data = JSON.parse(await readFile(pathToMoment, 'utf8')) as {
    kind: string; state: {
      player: { action: { kind: string } | null; x: number; y: number };
      umbrellaFlight: { slots: { player: { owner: string; holdArmed: boolean; latched: boolean; descending: boolean } | null } };
    };
  };
  expect(data.kind).toBe('mu-boxer-training-snapshot');
  expect(data.state.player.action?.kind).toBe('grandmaUmbrellaFlight');
  expect(data.state.umbrellaFlight.slots.player?.owner).toBe('player');
  expect(data.state.umbrellaFlight.slots.player?.latched).toBe(true);
  expect(data.state.umbrellaFlight.slots.player?.holdArmed).toBe(true);
  expect(data.state.umbrellaFlight.slots.player?.descending).toBe(false);
  expect(data.state.player.y).toBeGreaterThan(80);
  await page.screenshot({ path: path.join(shots(), 'flight-training-moment-steering-frozen-1280x1500-ru.png') });

  // Fresh page imports the real downloaded moment and continues the same flight to landing.
  await beginTraining(true);
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(pathToMoment);
  await expect(page.locator('#training-status')).toContainText('Момент восстановлен из файла');
  expect(await attr(page, 'player-action')).toBe('grandmaUmbrellaFlight');
  expect(await attr(page, 'player-flight')).toMatch(/^steering:1:/);
  expect(Number(await attr(page, 'player-x'))).toBeCloseTo(beforeX, 1);
  expect(Number(await attr(page, 'player-y'))).toBeCloseTo(beforeY, 1);
  expect(await attr(page, 'player-umbrella')).toBe('open@-10:1');
  await page.locator('#training-freeze').click();
  await waitWhen(page, async () => (await attr(page, 'player-flight')).startsWith('descending:1:'), 'restored flight starts release descent');
  await waitWhen(page, async () => Number(await attr(page, 'player-y')) === 0, 'restored flight touches down');
  await page.screenshot({ path: path.join(shots(), 'flight-training-moment-restored-landing-1280x1500-ru.png') });
  await actionClears(page, 'player');
  expect(await attr(page, 'player-flight')).toBe('');
  expect(await attr(page, 'player-umbrella')).toBe('');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(errors).toEqual([]);
});
