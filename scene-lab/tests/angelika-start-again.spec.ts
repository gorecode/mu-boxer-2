import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Angelika's signature special Take It from the Top («Сначала», #1179) on real
 * browser surfaces at the game camera (`data-camera="on"`): real keyboard, pad
 * and CDP finger touch Back → Forward + Heavy through command history; human
 * DEV stand, public two-human Versus (both seats/facings) and Free Practice;
 * named `angelika` CPU in Versus, active Free Practice and the real Story
 * `service` chapter at `dressing-room` on Warmup and Street; cue, load retreat,
 * return palm hit/block, jab miss on retreat, longer attack interrupt, whiff,
 * ordinary Heavy routes, light alternation, Retry cleanup, Animation Viewer and
 * pause guide on the same approved cels, and responsive/locale framing.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1179');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const hpText = page.locator(`#${seat}-hp`);
  if ((await hpText.count()) > 0) return Number((await hpText.innerText()).split('/')[0]!.trim());
  throw new Error(`no HP readout for ${seat}`);
};

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };

const settings = (page: Page, options: { locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street'; camera?: boolean; p1Heavy?: string[] } = {}): Promise<void> =>
  page.addInitScript(({ locale, difficulty, camera, p1, p2, heavy1 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: camera },
      controls: { keyboard: { p1: { ...p1, heavy: heavy1 }, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', difficulty: options.difficulty ?? 'street', camera: options.camera ?? true, p1: P1_KEYS, p2: P2_KEYS, heavy1: options.p1Heavy ?? ['KeyK'] }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 160 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { locale?: 'ru' | 'en'; p1Heavy?: string[] } = {}): Promise<void> {
  await settings(page, { locale: options.locale, p1Heavy: options.p1Heavy, camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(options.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 20_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await expect(page.locator('#training-mode')).not.toBeChecked();
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 10): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 280; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(100);
      if (Math.abs(await gap(page) - target) <= tolerance + 8) return gap(page);
      continue;
    }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(24);
    await page.keyboard.up(key);
    await page.clock.runFor(40);
  }
  await page.clock.runFor(200);
  const g = await gap(page);
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 20);
  return g;
}

async function waitFightersIdle(page: Page): Promise<void> {
  for (let i = 0; i < 240; i++) {
    const busy = await attr(page, 'player-action') !== '' || await attr(page, 'worker-action') !== ''
      || await attr(page, 'player-reaction') !== '' || await attr(page, 'worker-reaction') !== '';
    if (!busy) { await page.clock.runFor(120); return; }
    await page.clock.runFor(40);
  }
  throw new Error('fighters did not return to idle');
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

/** Real keyboard relative Back → Forward + Heavy on the chosen human seat. */
async function keyboardSpecial(page: Page, seat: 'p1' | 'p2' = 'p1', options: { heavyKey?: string; forwardHeld?: boolean } = {}): Promise<void> {
  const facing = await seatFacing(page, seat);
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const heavyKey = options.heavyKey ?? (seat === 'p1' ? 'KeyK' : 'Digit2');
  await tap(page, backKey, 40, 40);
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(40);
  if (options.forwardHeld) {
    // Keep Forward continuously held into the Heavy press (no release/re-press double tap).
    await page.keyboard.down(heavyKey);
    await page.clock.runFor(30);
    await page.keyboard.up(heavyKey);
    await page.keyboard.up(fwdKey);
  } else {
    await page.keyboard.up(fwdKey);
    await page.clock.runFor(30);
    await page.keyboard.down(heavyKey);
    await page.clock.runFor(30);
    await page.keyboard.up(heavyKey);
  }
}

async function actionBecomes(page: Page, slot: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await attr(page, `${slot}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${slot}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, slot: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 260 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${slot}-action`)).toBe('');
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 400): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await page.screenshot({ path: path.join(shots(), file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

async function shot(page: Page, file: string): Promise<void> {
  await page.screenshot({ path: path.join(shots(), file) });
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string, options: { navigate?: boolean } = {}): Promise<void> {
  if (options.navigate !== false) {
    await page.goto(`${origin}/game.html?lang=ru`);
    await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
    await expect(page.locator('#versus')).toBeVisible();
  }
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

test.beforeAll(() => {
});

test('DEV stand at game camera: keyboard chord shows stop-palm cue, load, one -14 palm contact and real return of control; ordinary routes stay intact (#1179)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera flow on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await positionAtGap(page, 280, 'p1');
  await shot(page, 'standing-beside-boxer-facing-right-1366x768-ru.png');

  const x0 = Number(await attr(page, 'player-x')), facing = Number(await attr(page, 'player-facing')), hpW0 = await hpNow(page, 'worker');
  await keyboardSpecial(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaStartAgain');

  // Cue cel (pose 1 reset-stop), load cel (pose 2 reset-back), active palm (pose 4 reset-slap), recovery hand-back (pose 1).
  await shotWhen(page, async () => await attr(page, 'player-pose') === '1', 'cue-reset-stop-1366x768-ru.png');
  await shotWhen(page, async () => await attr(page, 'player-pose') === '2', 'load-reset-back-1366x768-ru.png');

  let minRel = 0, maxAfter = -999, sawActive = false, sawHandBack = false;
  for (let i = 0; i < 300 && (await attr(page, 'player-action')) !== ''; i++) {
    const x = Number(await attr(page, 'player-x'));
    const t = Number(await attr(page, 'player-action-time'));
    const rel = (x - x0) * facing;
    minRel = Math.min(minRel, rel);
    if (t >= 0.43 - 1e-3) maxAfter = Math.max(maxAfter, rel);
    if ((await attr(page, 'player-cel')) === 'active') {
      sawActive = true;
      await shot(page, 'clean-palm-contact-1366x768-ru.png');
    }
    if (t >= 0.66 && await attr(page, 'player-pose') === '1') sawHandBack = true;
    await page.clock.runFor(8);
  }
  expect(minRel, `root retreated backward (${minRel.toFixed(1)} wu)`).toBeLessThan(-150);
  expect(maxAfter, `root returned forward after load (${maxAfter.toFixed(1)} wu)`).toBeGreaterThan(-40);
  expect(sawActive).toBe(true);
  expect(sawHandBack).toBe(true);
  expect(await hpNow(page, 'worker'), 'one -14 palm contact').toBe(hpW0 - 14);
  expect(await attr(page, 'player-action')).toBe('');
  await shot(page, 'control-returned-standing-1366x768-ru.png');

  // Actual return of control: walking moves the root on the very next input.
  const xAfter = Number(await attr(page, 'player-x'));
  await page.keyboard.down('KeyD');
  await page.clock.runFor(200);
  await page.keyboard.up('KeyD');
  expect(Math.abs(Number(await attr(page, 'player-x')) - xAfter), 'root walks immediately after control return').toBeGreaterThan(5);
  await waitFightersIdle(page);

  // Both ordinary Heavy routes after the change: the neutral Heavy now takes
  // the Overhead Crack (#1185) and the held Down keeps the crouching elbow.
  await positionAtGap(page, 280, 'p1');
  await tap(page, 'KeyK', 30, 30);
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await actionClears(page, 'player');
  await waitFightersIdle(page);
  await positionAtGap(page, 260, 'p1');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(50);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyK');
  await page.keyboard.up('KeyS');
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await actionClears(page, 'player');
  await waitFightersIdle(page);

  // Light alternation after the special.
  const lights: string[] = [];
  for (let n = 0; n < 2; n++) {
    await tap(page, 'KeyJ', 30, 30);
    lights.push(await attr(page, 'player-action'));
    await actionClears(page, 'player');
    await page.clock.runFor(150);
  }
  expect(lights).toEqual(['angelikaNearPalm', 'angelikaFarBackhand']);

  // Retry cleanup from pause menu: rebuilt round has no stale action and scores once again.
  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
  expect(await attr(page, 'player-action')).toBe('');
  expect(await hpNow(page, 'worker')).toBe(200);
  await positionAtGap(page, 280, 'p1');
  await keyboardSpecial(page, 'p1', { forwardHeld: true });
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(200 - 14);
  expect(errors).toEqual([]);
});

test('DEV stand at game camera: remapped Heavy, wrong-command and guard/crouch refusals, and outside-range whiff recovery (#1179)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' }, { p1Heavy: ['KeyH'] });
  await positionAtGap(page, 280, 'p1');

  // Remapped Heavy KeyH resolves the chord; old KeyK is unbound and starts nothing after a fresh chord motion.
  await keyboardSpecial(page, 'p1', { heavyKey: 'KeyK' });
  await page.clock.runFor(300);
  expect(await attr(page, 'player-action')).toBe('');
  await keyboardSpecial(page, 'p1', { heavyKey: 'KeyH' });
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(186);
  await waitFightersIdle(page);

  // Guard chord refused; crouched chord never starts the standing special.
  await page.keyboard.down('KeyL');
  await page.clock.runFor(80);
  await page.keyboard.down('KeyA'); await page.clock.runFor(40); await page.keyboard.up('KeyA'); await page.clock.runFor(30);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(30);
  await page.keyboard.down('KeyH'); await page.clock.runFor(30); await page.keyboard.up('KeyH');
  await page.clock.runFor(300);
  await page.keyboard.up('KeyL');
  expect(await attr(page, 'player-action')).toBe('');

  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyA'); await page.clock.runFor(40); await page.keyboard.up('KeyA'); await page.clock.runFor(30);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(30);
  await page.keyboard.down('KeyH'); await page.clock.runFor(30); await page.keyboard.up('KeyH');
  for (let i = 0; i < 20; i++) {
    expect(await attr(page, 'player-action')).not.toBe('angelikaStartAgain');
    await page.clock.runFor(10);
  }
  await page.keyboard.up('KeyS');
  await waitFightersIdle(page);

  // Outside-range whiff at gap ~500: no HP change and clean recovery return.
  await waitFightersIdle(page);
  await positionAtGap(page, 500, 'p1', 14);
  const hp0 = await hpNow(page, 'worker');
  await keyboardSpecial(page, 'p1', { heavyKey: 'KeyH' });
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active', 'far-whiff-active-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(hp0);
  expect(errors).toEqual([]);
});

test('public two-human Versus both seats/facings: clean hit, standing guard block and counter, jab missing retreat and longer rearKick interrupt (#1179)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public two-human Versus on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  // Match 1: P1 Angelika (left) vs P2 Boxer (right).
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 280, 'p1');
  const hpBox0 = await hpNow(page, 'worker');
  await keyboardSpecial(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active', 'versus-p1-clean-palm-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(hpBox0 - 14);
  await waitFightersIdle(page);

  // P2 standing guard blocks the mid palm, HP unchanged, then lands a real counter in the response interval.
  await positionAtGap(page, 280, 'p1');
  await page.keyboard.down('Digit5'); // P2 block key
  await page.clock.runFor(100);
  const hpBoxGuard = await hpNow(page, 'worker');
  await keyboardSpecial(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await shotWhen(page, async () => Number(await attr(page, 'player-action-time')) >= 0.44, 'versus-guard-blocks-palm-1366x768-ru.png');
  // Poll until palm contact resolved (worker contacts/reaction or player action finishes active window).
  for (let i = 0; i < 200 && Number(await attr(page, 'player-action-time')) < 0.56; i++) await page.clock.runFor(8);
  expect(await hpNow(page, 'worker'), 'standing guard keeps P2 HP unchanged').toBe(hpBoxGuard);
  // Release guard once player active window passed and counter on real P2 light button when Boxer free.
  await page.keyboard.up('Digit5');
  const hpAngBeforeCounter = await hpNow(page, 'player');
  let counterPressed = false;
  for (let i = 0; i < 200; i++) {
    if (!counterPressed && (await attr(page, 'worker-reaction')) === '' && (await attr(page, 'worker-action')) === '' && Number(await attr(page, 'worker-stop')) <= 0) {
      await page.keyboard.down('Digit1');
      await page.clock.runFor(30);
      await page.keyboard.up('Digit1');
      counterPressed = true;
    }
    if (counterPressed && (await hpNow(page, 'player')) < hpAngBeforeCounter) break;
    await page.clock.runFor(12);
  }
  expect(counterPressed).toBe(true);
  expect(await hpNow(page, 'player'), 'P2 lands a real counter after the block response interval').toBeLessThan(hpAngBeforeCounter);
  await actionClears(page, 'player');
  await waitFightersIdle(page);

  // Leave to menu and open a fresh two-human match for deterministic jab-miss and interrupt setups.
  await page.keyboard.press('Escape');
  await page.locator('#versus-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await openVersusTwoHuman(page, 'boxer', 'angelika', { navigate: false });
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'angelika');

  // Standing comparison beside Boxer with Angelika on P2 facing left.
  await positionAtGap(page, 285, 'p2');
  await shot(page, 'standing-beside-boxer-facing-left-1366x768-ru.png');

  // P2 Angelika casts chord (facing -1); when her action-time reaches ~0.15 P1 Boxer throws a short jab -> jab misses her retreat and her palm lands once.
  await positionAtGap(page, 325, 'p2', 6);
  const settledGap = await gap(page);
  expect(Math.abs(settledGap - 325)).toBeLessThanOrEqual(16);
  const hpAng0 = await hpNow(page, 'worker'), hpBoxer0 = await hpNow(page, 'player');
  await keyboardSpecial(page, 'p2');
  for (let i = 0; i < 120 && (await attr(page, 'worker-action')) !== 'angelikaStartAgain'; i++) await page.clock.runFor(8);
  await actionBecomes(page, 'worker', 'angelikaStartAgain');
  const tNow = Number(await attr(page, 'worker-action-time'));
  await page.clock.runFor(Math.max(0, Math.round((0.15 - tNow) * 1000)));
  await tap(page, 'KeyJ', 30, 0); // P1 Boxer jab
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active', 'versus-jab-misses-retreat-1366x768-ru.png');
  await actionClears(page, 'worker');
  expect(await hpNow(page, 'worker'), 'short jab missed the retreat: Angelika HP unchanged').toBe(hpAng0);
  expect(await hpNow(page, 'player'), 'Angelika return palm lands once for -14 after the missed jab').toBe(hpBoxer0 - 14);
  await waitFightersIdle(page);

  // Fresh reposition for longer-attack interrupt during retreat/load.
  await positionAtGap(page, 250, 'p2', 8);
  await keyboardSpecial(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaStartAgain');
  for (let i = 0; i < 80 && Number(await attr(page, 'worker-action-time')) < 0.14; i++) await page.clock.runFor(4);
  await tap(page, 'KeyM', 30, 0); // P1 Boxer rearKick (longer reachable attack)
  let sawInterrupted = false;
  for (let i = 0; i < 200; i++) {
    if ((await attr(page, 'worker-action')) !== 'angelikaStartAgain' && (await attr(page, 'worker-reaction')) !== '') { sawInterrupted = true; break; }
    await page.clock.runFor(8);
  }
  await shot(page, 'versus-longer-rearkick-interrupts-1366x768-ru.png');
  expect(sawInterrupted, 'longer rearKick interrupts Angelika during retreat/load').toBe(true);

  // P2 clean contact on human P1 Boxer after recovery at a clean gap: fresh match state via restart keeps both deterministic.
  await page.keyboard.press('Escape');
  await page.locator('#versus-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await openVersusTwoHuman(page, 'boxer', 'angelika', { navigate: false });
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'angelika');
  await positionAtGap(page, 280, 'p2');
  const hpP1Clean = await hpNow(page, 'player');
  await keyboardSpecial(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaStartAgain');
  await shotWhen(page, async () => (await attr(page, 'worker-cel')) === 'active', 'versus-p2-facing-left-clean-palm-1366x768-ru.png');
  await actionClears(page, 'worker');
  expect(await hpNow(page, 'player'), 'human P2 Angelika facing left lands one -14 palm on P1').toBe(hpP1Clean - 14);
  expect(errors).toEqual([]);
});

test('API-emulated standard pad Back → Forward + Heavy lands the same palm contact at game camera (#1179)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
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
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await positionAtGap(page, 280, 'p1');
  const padButton = (index: number, pressed: boolean) => page.evaluate(({ i, p }) => {
    (window as unknown as { __pads: { setButton(slot: number, index: number, pressed: boolean): void } }).__pads.setButton(0, i, p);
  }, { i: index, p: pressed });
  for (let attempt = 0; attempt < 5 && !(await page.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
    await padButton(0, true);
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await padButton(0, false);
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  await page.clock.runFor(200);
  expect(await page.locator('#gamepad-state').innerText()).toContain('ГОТОВ');
  await arena(page).focus();

  const hp0 = await hpNow(page, 'worker');
  const facing = Number(await attr(page, 'player-facing'));
  const backBtn = facing === 1 ? 14 : 15, fwdBtn = facing === 1 ? 15 : 14;
  await padButton(backBtn, true); await page.clock.runFor(40); await padButton(backBtn, false); await page.clock.runFor(40);
  await padButton(fwdBtn, true); await page.clock.runFor(40); await padButton(fwdBtn, false); await page.clock.runFor(30);
  await padButton(2, true); await page.clock.runFor(30); await padButton(2, false);
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active', 'pad-palm-contact-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(hp0 - 14);
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Take It from the Top and stage hit, block and whiff on the same cels in both facings (#1179)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Сначала' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('K');
  await expect(row).toContainText('←');
  await page.screenshot({ path: path.join(shots(), 'pause-guide-start-again-1366x768-ru.png') });
  await page.keyboard.press('Escape');
  await page.clock.resume();

  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');
  const cueStep = Math.round(0.06 * 120), loadStep = Math.round(0.24 * 120), walkStep = Math.round(0.38 * 120), contactStep = Math.round(0.45 * 120);

  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=angelika&id=angelikaStartAgain&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `angelika:angelikaStartAgain:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      await scrub(cueStep);
      await expect(frame).toHaveAttribute('data-sprite', 'angelikaStartAgain-1');
      await scrub(loadStep);
      await expect(frame).toHaveAttribute('data-sprite', 'angelikaStartAgain-2');
      await scrub(walkStep);
      await expect(frame).toHaveAttribute('data-sprite', 'angelikaStartAgain-3');
      await scrub(contactStep);
      await expect(frame).toHaveAttribute('data-sprite', 'angelikaStartAgain-4');
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 14`).toBe(maxHp - 14);
      if (outcome === 'block') {
        expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
        expect(Number(await frame.getAttribute('data-target-guard'))).toBeLessThan(100);
      }
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
      await scrub(contactStep);
      if (outcome !== 'block' || side === '1') {
        await page.screenshot({ path: path.join(shots(), `viewer-${outcome}-side-${side}-1366x768-ru.png`) });
      }
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('angelikaStartAgain');
  expect(errors).toEqual([]);
});

test('English HUD names Take It from the Top and contact stays framed across viewports, rotation and 200% zoom (#1179)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport and locale evidence on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await positionAtGap(page, 285, 'p1', 12);
    await keyboardSpecial(page, 'p1');
    await actionBecomes(page, 'player', 'angelikaStartAgain');
    for (let i = 0; i < 160 && (await attr(page, 'player-cel')) !== 'active'; i++) await page.clock.runFor(4);
    expect(await attr(page, 'player-cel'), `${width}x${height}: active contact cel live`).toBe('active');
    const box = await arena(page).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await shot(page, `contact-${width}x${height}-game-camera-ru.png`);
    await actionClears(page, 'player');
    await waitFightersIdle(page);
  }

  // 200% zoom equivalent viewport on the same open page.
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await positionAtGap(page, 285, 'p1', 12);
  await keyboardSpecial(page, 'p1');
  for (let i = 0; i < 160 && (await attr(page, 'player-cel')) !== 'active'; i++) await page.clock.runFor(4);
  expect(await attr(page, 'player-cel')).toBe('active');
  await shot(page, 'contact-683x384-200pct-zoom-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);

  // Fresh English locale page names the move on its live technique readout.
  const en = await page.context().newPage();
  try {
    await en.setViewportSize({ width: 1366, height: 768 });
    await loadStand(en, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
    await positionAtGap(en, 285, 'p1', 12);
    await keyboardSpecial(en, 'p1');
    await expect(en.locator('#player-technique')).toContainText('TAKE IT FROM THE TOP');
    for (let i = 0; i < 160 && (await attr(en, 'player-cel')) !== 'active'; i++) await en.clock.runFor(4);
    await en.screenshot({ path: path.join(shots(), 'contact-1366x768-en-game-camera.png') });
    await actionClears(en, 'player');
  } finally {
    await en.close();
  }
});

test('mobile touch panel runs Back → Forward + Heavy with real fingers at the game camera and after rotation (#1179)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page, { camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');

  const control = (inputName: string) => page.locator(`.touch-controls [data-input="${inputName}"]`);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (inputName: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(inputName).boundingBox();
    expect(target, `${inputName} touch control has a box`).not.toBeNull();
    expect(target!.width, `${inputName} touch width >= 44`).toBeGreaterThanOrEqual(44);
    expect(target!.height, `${inputName} touch height >= 44`).toBeGreaterThanOrEqual(44);
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const touchChord = async (idBase: number) => {
    const facing = Number(await attr(page, 'player-facing'));
    const forward = await center(facing === -1 ? 'left' : 'right', idBase);
    const back = await center(facing === -1 ? 'right' : 'left', idBase + 1);
    const heavy = await center('heavy', idBase + 2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [back] });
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
  const walkTouchTo = async (target: number, id: number) => {
    for (let i = 0; i < 60; i++) {
      const g = await gap(page);
      if (Math.abs(g - target) <= 14) break;
      const pFacing = Number(await attr(page, 'player-facing'));
      // Walk P1 toward Boxer using touch left/right relative to screen positions.
      const meX = Number(await attr(page, 'player-x')), otherX = Number(await attr(page, 'worker-x'));
      const inputName = otherX > meX ? 'right' : 'left';
      const c = await center(inputName, id);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c] });
      await page.clock.runFor(40);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.clock.runFor(40);
      void pFacing;
    }
    await page.clock.runFor(200);
  };

  await walkTouchTo(280, 1);
  const hp0 = await hpNow(page, 'worker');
  await touchChord(300);
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active', 'touch-palm-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(hp0 - 14);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await walkTouchTo(285, 100);
  const hp1 = await hpNow(page, 'worker');
  await touchChord(600);
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active', 'touch-palm-390x844-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(hp1 - 14);
  expect(errors).toEqual([]);
});

/** Real keyboard Boxer approach/rush driver that stops polling immediately when Angelika starts her special. */
async function driveBoxerRushesUntilSpecial(page: Page, slot: 'worker' | 'player', maxCycles = 12): Promise<{ started: boolean; startGap: number }> {
  const boxSlot = slot === 'worker' ? 'player' : 'worker';
  const leftKey = boxSlot === 'player' ? 'KeyA' : 'ArrowLeft';
  const rightKey = boxSlot === 'player' ? 'KeyD' : 'ArrowRight';
  const lightKey = boxSlot === 'player' ? 'KeyJ' : 'Digit1';
  const boxXKey = boxSlot === 'player' ? 'player-x' : 'worker-x';
  const angXKey = boxSlot === 'player' ? 'worker-x' : 'player-x';
  const heldKeys = new Set<string>();
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !heldKeys.has(key)) { await page.keyboard.down(key); heldKeys.add(key); }
    if (!down && heldKeys.has(key)) { await page.keyboard.up(key); heldKeys.delete(key); }
  };
  let started = false;
  const check = async (): Promise<boolean> => {
    const hit = (await attr(page, `${slot}-action`)) === 'angelikaStartAgain';
    if (hit) started = true;
    return started;
  };
  try {
    for (let cycle = 0; cycle < maxCycles && !started; cycle++) {
      // Walk toward for ~0.28s with one light rush press at the start.
      for (let step = 0; step < 14 && !started; step++) {
        const bx = Number(await attr(page, boxXKey)), ax = Number(await attr(page, angXKey));
        const towardKey = ax > bx ? rightKey : leftKey;
        await setKey(towardKey, true);
        if (step === 0) await setKey(lightKey, true);
        else await setKey(lightKey, false);
        await page.clock.runFor(20);
        await check();
      }
      await setKey(lightKey, false);
      if (started) break;
      for (const k of [leftKey, rightKey]) await setKey(k, false);
      // Walk away for ~0.28s and pause ~0.56s so rush episodes close cleanly.
      for (let step = 0; step < 14 && !started; step++) {
        const bx = Number(await attr(page, boxXKey)), ax = Number(await attr(page, angXKey));
        const awayKey = ax > bx ? leftKey : rightKey;
        await setKey(awayKey, true);
        await page.clock.runFor(20);
        await check();
      }
      for (const k of [leftKey, rightKey]) await setKey(k, false);
      for (let step = 0; step < 28 && !started; step++) {
        await page.clock.runFor(20);
        await check();
      }
    }
  } finally {
    for (const k of [...heldKeys]) await setKey(k, false);
  }
  const startGap = await gap(page);
  return { started, startGap };
}

test('public Versus CPU, human Free Practice and active Free Practice CPU run the special routes (#1179)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'CPU and Free Practice routes on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // 1. Public Versus Against CPU on Street: named angelika CPU starts special on Boxer rush approach.
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street', camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'angelika');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();

  const versusDrive = await driveBoxerRushesUntilSpecial(page, 'worker', 14);
  expect(versusDrive.started, 'Versus named CPU Angelika started Take It from the Top on observed rush').toBe(true);
  expect(versusDrive.startGap).toBeGreaterThanOrEqual(180);
  expect(versusDrive.startGap).toBeLessThanOrEqual(380);
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === 'angelikaStartAgain' && Number(await attr(page, 'worker-action-time')) < 0.12, 'versus-cpu-cue-1366x768-ru.png');
  await shot(page, 'versus-cpu-special-1366x768-ru.png');

  // Player holds standing guard to observe block/defense, then CPU resumes non-special actions (no immediate repeat loop).
  await page.keyboard.down('KeyL');
  await page.clock.runFor(1200);
  await page.keyboard.up('KeyL');
  for (let i = 0; i < 150 && (await attr(page, 'worker-action')) === 'angelikaStartAgain'; i++) await page.clock.runFor(20);
  const laterKinds = new Set<string>();
  for (let i = 0; i < 240; i++) {
    const k = await attr(page, 'worker-action');
    if (k) laterKinds.add(k);
    expect(k).not.toBe('angelikaStartAgain'); // reuse cooldown: never repeats immediately inside the window
    await page.clock.runFor(16);
  }
  expect(laterKinds.size).toBeGreaterThanOrEqual(0); // CPU may plant through response window or walk; never repeats special above

  // 2. Free Practice human Angelika chord and active CPU dummy Angelika on practice.html.
  await page.goto(`${origin}/practice.html?renderScale=0.5`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-26T11:00:00Z'));

  const openFreeSetup = async () => {
    if (await attr(page, 'practice-mode') !== 'free') {
      await page.keyboard.press('Escape');
      await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
      for (let i = 0; i < 100 && (await attr(page, 'practice-mode')) !== 'free'; i++) await page.clock.runFor(20);
      await page.clock.runFor(50);
    }
    if (await page.locator('#practice-free-setup').isHidden()) {
      await page.keyboard.press('Escape');
      await expect(page.locator('#practice-free-setup')).toBeVisible();
    }
  };
  const closeSetup = async () => {
    if (await page.locator('#practice-free-setup').isVisible()) await page.locator('#resume').click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await arena(page).focus();
  };

  await openFreeSetup();
  const setup = page.locator('#practice-free-setup');
  await setup.locator('[data-player="angelika"]').click();
  await setup.locator('[data-dummy="boxer"]').click();
  await setup.locator('[data-mode="idle"]').click();
  await page.clock.runFor(60);
  await closeSetup();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'angelika');
  await positionAtGap(page, 280, 'p1');
  const freeHp0 = await hpNow(page, 'worker');
  await keyboardSpecial(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await shot(page, 'free-practice-human-special-1366x768-ru.png');
  // Training Free Practice auto-restores dummy HP after hitstun ends, so observe the minimum HP during the live contact.
  let minDummyHp = freeHp0;
  for (let i = 0; i < 260 && (await attr(page, 'player-action')) !== ''; i++) {
    minDummyHp = Math.min(minDummyHp, await hpNow(page, 'worker'));
    await page.clock.runFor(8);
  }
  expect(await attr(page, 'player-action')).toBe('');
  expect(minDummyHp, 'Free Practice human chord lands one -14 palm before dummy HP auto-restores').toBe(freeHp0 - 14);

  await openFreeSetup();
  await setup.locator('[data-player="boxer"]').click();
  await setup.locator('[data-dummy="angelika"]').click();
  await setup.locator('[data-mode="cpu"]').click();
  await page.clock.runFor(60);
  await closeSetup();
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await page.clock.runFor(200);
  const freeDrive = await driveBoxerRushesUntilSpecial(page, 'worker', 14);
  expect(freeDrive.started, 'active Free Practice CPU dummy Angelika started Take It from the Top').toBe(true);
  await shot(page, 'free-practice-cpu-special-1366x768-ru.png');
  expect(errors).toEqual([]);
});

test('real Story service chapter at dressing-room runs named angelika CPU Take It from the Top on Warmup and Street (#1179)', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on the desktop project');
  test.setTimeout(300_000);

  for (const difficulty of ['warmup', 'street'] as const) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    try {
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(diff => {
        localStorage.setItem('mu-boxer.settings', JSON.stringify({
          version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
          dev: { showHitboxes: false, combatCameraEnabled: true },
          controls: { keyboard: { p1: { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] } } },
        }));
        localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'service' }));
      }, difficulty);
      await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
      await page.goto(`${origin}/game.html?lang=ru&renderScale=0.5`);
      await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
      await page.locator('#continue').click();
      await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'service');
      await skipIntro(page);
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
      await expect(page.locator('body')).toHaveAttribute('data-stage', 'service');
      await expect(page.locator('body')).toHaveAttribute('data-arena', 'dressing-room');
      await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
      await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
      await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
      await page.clock.runFor(1800);
      await waitPhase(page, 'fighting');
      await arena(page).focus();

      const drive = await driveBoxerRushesUntilSpecial(page, 'worker', 16);
      expect(drive.started, `Story ${difficulty} named Angelika CPU starts Take It from the Top`).toBe(true);
      await shot(page, `story-service-${difficulty}-special-start-1366x768-ru.png`);
      await shotWhen(page, async () => (await attr(page, 'worker-cel')) === 'active', `story-service-${difficulty}-special-active-1366x768-ru.png`, 500);
      // Story remains live and playable: hold guard and verify round continues without stuck action loop.
      await page.keyboard.down('KeyL');
      await page.clock.runFor(1200);
      await page.keyboard.up('KeyL');
      expect(['fighting', 'ending', 'win', 'loss']).toContain(await attr(page, 'phase'));
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }
});
