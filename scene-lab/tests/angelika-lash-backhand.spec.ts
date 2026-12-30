import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Angelika's Lash Backhand «Наотмашь» (#1186) on the real browser fight surfaces
 * at the game camera: relative Back + Heavy on remappable keyboard, API-emulated
 * standard pad and real multi-touch; differentiation from neutral Heavy
 * (Overhead Crack); one torso-line hit, legal standing guard block, inner/outer
 * whiff and planted supports; responsive viewport/rotation/zoom evidence; and
 * the named `angelika` CPU starting Lash Backhand at public Versus CPU, active
 * Free Practice CPU and real Story `service` at `dressing-room` on Warmup and
 * Street.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1186');
test.use({ video: 'off' });

const KEY = 'angelikaLashBackhand';
const OVERHEAD = 'angelikaOverheadCrack';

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

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['KeyI'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };
const backDamageOn = (difficulty: 'warmup' | 'street'): number => difficulty === 'warmup' ? 10 : 14;

interface StandOptions { locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street'; p1Heavy?: string[] }

const settings = (page: Page, options: StandOptions = {}): Promise<void> => page.addInitScript(opts => {
  const locale = opts.locale ?? 'ru';
  const difficulty = opts.difficulty ?? 'street';
  const p1 = { ...opts.p1, heavy: opts.p1Heavy ?? ['KeyK'] };
  const p2 = opts.p2 ?? { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };
  localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty, soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: { keyboard: { p1, p2 } },
  }));
}, { locale: options.locale, difficulty: options.difficulty, p1: { ...P1_KEYS, ...(options.p1Heavy ? { heavy: options.p1Heavy } : {}) }, p1Heavy: options.p1Heavy, p2: P2_KEYS }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 160 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: StandOptions = {}): Promise<void> {
  await settings(page, options);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toBeVisible({ timeout: 20_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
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

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 16): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 400; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(100);
      if (Math.abs(await gap(page) - target) <= tolerance + 10) return gap(page);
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
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 40);
  return g;
}

async function backHeavy(page: Page, backKey = 'KeyA', heavyKey = 'KeyK', holdAfterMs = 40): Promise<void> {
  await page.keyboard.down(backKey);
  await page.clock.runFor(40);
  await page.keyboard.down(heavyKey);
  await page.clock.runFor(30);
  await page.keyboard.up(heavyKey);
  await page.clock.runFor(holdAfterMs);
  await page.keyboard.up(backKey);
}

async function tap(page: Page, key: string, down = 40, after = 40): Promise<void> {
  await page.keyboard.down(key);
  await page.clock.runFor(down);
  await page.keyboard.up(key);
  await page.clock.runFor(after);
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

async function actionBecomes(page: Page, slot: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await attr(page, `${slot}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${slot}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, slot: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 300 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${slot}-action`)).toBe('');
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 600): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await page.screenshot({ path: path.join(shots(), file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

async function minTargetHpDuringAction(page: Page, slot: 'worker' | 'player', before: number): Promise<number> {
  let min = before;
  for (let i = 0; i < 260 && (await attr(page, `${slot}-action`)) !== ''; i++) {
    min = Math.min(min, await hpNow(page, slot === 'worker' ? 'player' : 'worker'));
    await page.clock.runFor(8);
  }
  return min;
}

/**
 * Offers real torso-line recovery openings with keyboard input only: keeps the
 * human Boxer near the body-line band and whiffs Lead Kick just outside its
 * reach so the spent strike opens her torso-line recovery window. The driver
 * only observes the CPU's start; it never injects a position or action.
 */
async function driveOpeningsUntilBackhand(page: Page, slot: 'worker' | 'player' = 'worker', maxSteps = 2400): Promise<{ started: boolean; startGap: number; whiffs: number; jumps: number }> {
  const boxSlot = slot === 'worker' ? 'player' : 'worker';
  const leftKey = boxSlot === 'player' ? 'KeyA' : 'ArrowLeft';
  const rightKey = boxSlot === 'player' ? 'KeyD' : 'ArrowRight';
  const kickKey = boxSlot === 'player' ? 'KeyN' : 'Digit3';
  const held = new Set<string>();
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !held.has(key)) { await page.keyboard.down(key); held.add(key); }
    if (!down && held.has(key)) { await page.keyboard.up(key); held.delete(key); }
  };
  const jumpKey = boxSlot === 'player' ? 'KeyI' : 'Digit6';
  const cpuStarted = async (): Promise<boolean> => (await attr(page, `${slot}-action`)) === KEY;
  let started = false, startGap = 0, whiffs = 0, lastWhiff = -100, lastJump = -100, jumps = 0;
  try {
    for (let i = 0; i < maxSteps && !started; i++) {
      if ((await attr(page, 'phase')) !== 'fighting') break;
      if (await cpuStarted()) { started = true; startGap = await gap(page); break; }
      const bx = Number(await attr(page, `${boxSlot}-x`)), ax = Number(await attr(page, `${slot}-x`));
      const g = Math.abs(ax - bx);
      const towardKey = ax > bx ? rightKey : leftKey;
      const awayKey = ax > bx ? leftKey : rightKey;
      const busy = (await attr(page, `${boxSlot}-action`)) !== '' || (await attr(page, `${boxSlot}-reaction`)) !== ''
        || Number(await attr(page, `${boxSlot}-y`)) > 0;
      if (busy) {
        await setKey(towardKey, false); await setKey(awayKey, false);
      } else if (g < 400) {
        if (i - lastJump >= 20) {
          // Real backward jumps reopen close spawn/walk-in spacing without injecting positions.
          lastJump = i; jumps += 1;
          await setKey(towardKey, false); await setKey(awayKey, true);
          await page.keyboard.down(jumpKey);
          await page.clock.runFor(30);
          await page.keyboard.up(jumpKey);
          let airborne = false;
          for (let k = 0; k < 300 && !started; k++) {
            await page.clock.runFor(16);
            if (await cpuStarted()) { started = true; startGap = await gap(page); break; }
            const y = Number(await attr(page, `${boxSlot}-y`));
            if (y > 0) airborne = true;
            else if (airborne) break;
          }
          await setKey(awayKey, false);
        } else {
          await setKey(towardKey, false); await setKey(awayKey, true);
        }
      } else if (g > 480) {
        await setKey(awayKey, false); await setKey(towardKey, true);
      } else if (g >= 422 && i - lastWhiff >= 36) {
        await setKey(towardKey, false); await setKey(awayKey, false);
        lastWhiff = i; whiffs += 1;
        await page.keyboard.down(kickKey);
        await page.clock.runFor(20);
        await page.keyboard.up(kickKey);
      } else {
        await setKey(towardKey, false); await setKey(awayKey, false);
      }
      await page.clock.runFor(16);
      if (!started && await cpuStarted()) { started = true; startGap = await gap(page); }
    }
  } finally {
    for (const key of [...held]) await setKey(key, false);
  }
  return { started, startGap, whiffs, jumps };
}

test('DEV stand at game camera: real keyboard Back + Heavy lands one torso contact and keeps neutral Heavy, retreat and whiffs (#1186)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera flow on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await positionAtGap(page, 440, 'p1');
  await waitFightersIdle(page);

  // Back + Heavy lands one body-line contact; active drawing is b-strike (pose 3) and HUD names «Наотмашь».
  const hpBefore = await hpNow(page, 'worker');
  await backHeavy(page);
  await actionBecomes(page, 'player', KEY);
  await expect(page.locator('#player-technique')).toContainText('НАОТМАШЬ');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY
    && Number(await attr(page, 'player-action-time')) >= 0.14 && Number(await attr(page, 'player-action-time')) < 0.25,
  'backhand-windup-b-back-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'active',
    'backhand-crack-b-strike-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'active crack draws the b-strike slot').toBe('3');
  await actionClears(page, 'player');
  expect(hpBefore - await hpNow(page, 'worker'), 'one clean torso-line hit scores 14').toBe(14);

  // Neutral Heavy stays Overhead Crack at its own band.
  await waitFightersIdle(page);
  await positionAtGap(page, 490, 'p1');
  await waitFightersIdle(page);
  await tap(page, 'KeyK');
  await actionBecomes(page, 'player', OVERHEAD);
  await actionClears(page, 'player');
  await waitFightersIdle(page);

  // Normal retreat with Back alone never attacks; pressing Heavy while Back held then starts Lash Backhand.
  await positionAtGap(page, 430, 'p1');
  await waitFightersIdle(page);
  const gapBeforeRetreat = await gap(page);
  const hpRetreat = await hpNow(page, 'worker');
  await page.keyboard.down('KeyA');
  await page.clock.runFor(140);
  expect(await attr(page, 'player-action'), 'holding Back alone starts no attack').toBe('');
  await page.keyboard.down('KeyK');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyK');
  await page.keyboard.up('KeyA');
  expect(gapBeforeRetreat).toBeLessThan(700);
  await actionBecomes(page, 'player', KEY);
  const minWorkerHp = await minTargetHpDuringAction(page, 'player', hpRetreat);
  expect(hpRetreat - minWorkerHp, 'backhand from retreat lands one contact within its torso band').toBe(14);

  // Outer whiff beyond 575 wu and inner overshoot whiff close in deal no damage and recover cleanly.
  await waitFightersIdle(page);
  for (const farGap of [650, 300]) {
    await positionAtGap(page, farGap, 'p1', 18);
    await waitFightersIdle(page);
    const farHp = await hpNow(page, 'worker');
    await backHeavy(page);
    await actionBecomes(page, 'player', KEY);
    await actionClears(page, 'player');
    expect(await hpNow(page, 'worker'), `whiff at gap ~${farGap} scores nothing`).toBe(farHp);
    await waitFightersIdle(page);
  }
  expect(errors).toEqual([]);
});

test('public two-human Versus: both facings land once and a legal standing guard blocks (#1186)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public two-human Versus on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  // A slow frame between input samples can skip the entire 80 ms strike.
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));

  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 440, 'p1');
  const hpBox0 = await hpNow(page, 'worker');
  await backHeavy(page, 'KeyA', 'KeyK');
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'active',
    'versus-p1-backhand-active-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'P1 Back + Heavy lands once').toBe(hpBox0 - 14);
  await waitFightersIdle(page);

  // P2 standing guard blocks the body-line cast legally (HP unchanged).
  await positionAtGap(page, 440, 'p1');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(120);
  const hpGuard = await hpNow(page, 'worker');
  await backHeavy(page, 'KeyA', 'KeyK');
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'worker-blocking')) === 'true' && (await attr(page, 'player-cel')) === 'active'
    || (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'active',
  'versus-standing-guard-blocks-backhand-1366x768-ru.png');
  await actionClears(page, 'player');
  await page.keyboard.up('Digit5');
  expect(await hpNow(page, 'worker'), 'standing guard keeps P2 HP unchanged').toBe(hpGuard);

  // P2 Angelika facing left: relative Back is ArrowRight; Back + Heavy differs from neutral Digit2 Heavy.
  await openVersusTwoHuman(page, 'boxer', 'angelika');
  await positionAtGap(page, 440, 'p2');
  const hpBox1 = await hpNow(page, 'player');
  await backHeavy(page, 'ArrowRight', 'Digit2');
  await actionBecomes(page, 'worker', KEY);
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'active',
    'versus-p2-facing-left-backhand-active-1366x768-ru.png');
  await actionClears(page, 'worker');
  expect(await hpNow(page, 'player'), 'left-facing P2 Back + Heavy lands once').toBe(hpBox1 - 14);
  await waitFightersIdle(page);

  await positionAtGap(page, 490, 'p2');
  await tap(page, 'Digit2');
  await actionBecomes(page, 'worker', OVERHEAD);
  await actionClears(page, 'worker');
  expect(errors).toEqual([]);
});

test('remapped Heavy key and API-emulated standard pad run Back + Heavy on the shared route (#1186)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'remapped keyboard and emulated pad on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // Remapped Heavy KeyH: default KeyK is unbound; KeyA + KeyH starts Lash Backhand.
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' }, { p1Heavy: ['KeyH'] });
  await positionAtGap(page, 440, 'p1');
  await page.keyboard.down('KeyA');
  await page.clock.runFor(50);
  await tap(page, 'KeyK');
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await attr(page, 'player-action'), 'unbound KeyK never starts an attack').toBe('');
  await positionAtGap(page, 440, 'p1');
  await waitFightersIdle(page);
  const hp0 = await hpNow(page, 'worker');
  await backHeavy(page, 'KeyA', 'KeyH');
  await actionBecomes(page, 'player', KEY);
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'remapped Back + KeyH lands the same single contact').toBe(hp0 - 14);
  expect(errors).toEqual([]);

  // Fresh page with an API-emulated standard pad: D-pad Left (button 14) + Heavy (button 2).
  const padPage = await page.context().newPage();
  try {
    await padPage.addInitScript(() => {
      const make = (id: string, index: number) => ({
        id, index, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      });
      const pads = [make('Xbox Wireless Controller', 0)];
      Object.defineProperty(navigator, 'getGamepads', {
        configurable: true,
        value: () => pads.filter(pad => pad.connected),
      });
      (window as unknown as { __pads: unknown }).__pads = {
        setButton(slot: number, index: number, pressed: boolean) {
          const pad = pads[slot]!;
          pad.buttons[index] = { pressed, touched: pressed, value: pressed ? 1 : 0 };
          pad.timestamp += 1;
        },
        connect(slot: number, connected: boolean) {
          pads[slot]!.connected = connected;
        },
      };
    });
    await loadStand(padPage, { p1: 'angelika', p2: 'boxer' });
    for (let attempt = 0; attempt < 3 && !(await padPage.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
      await padPage.evaluate(() => { (window as unknown as { __pads: { setButton(s: number, b: number, p: boolean): void } }).__pads.setButton(0, 0, true); });
      await padPage.clock.runFor(80);
      await padPage.evaluate(() => { (window as unknown as { __pads: { setButton(s: number, b: number, p: boolean): void } }).__pads.setButton(0, 0, false); });
      await padPage.clock.runFor(80);
    }
    await positionAtGap(padPage, 440, 'p1');
    await waitFightersIdle(padPage);
    const padHp0 = await hpNow(padPage, 'worker');
    await padPage.evaluate(() => { (window as unknown as { __pads: { setButton(s: number, b: number, p: boolean): void } }).__pads.setButton(0, 14, true); });
    await padPage.clock.runFor(40);
    await padPage.evaluate(() => { (window as unknown as { __pads: { setButton(s: number, b: number, p: boolean): void } }).__pads.setButton(0, 2, true); });
    await padPage.clock.runFor(40);
    await actionBecomes(padPage, 'player', KEY);
    await padPage.evaluate(() => { (window as unknown as { __pads: { setButton(s: number, b: number, p: boolean): void } }).__pads.setButton(0, 2, false); });
    await shotWhen(padPage, async () => (await attr(padPage, 'player-cel')) === 'active', 'pad-backhand-active-1366x768-ru.png');
    await padPage.evaluate(() => { (window as unknown as { __pads: { setButton(s: number, b: number, p: boolean): void } }).__pads.setButton(0, 14, false); });
    await actionClears(padPage, 'player');
    expect(await hpNow(padPage, 'worker'), 'pad Back + Heavy lands one torso hit').toBe(padHp0 - 14);
  } finally {
    await padPage.close();
  }
});

test('pause guide and English HUD name Lash Backhand with its Back + Heavy recipe (#1186)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'guide and locale checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Наотмашь' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('←');
  await expect(row).toContainText('K');
  const crackRow = guide.locator('.guide-item').filter({ hasText: 'Хлопок сверху' });
  await expect(crackRow).toHaveCount(1);

  const en = await page.context().newPage();
  try {
    await en.setViewportSize({ width: 1366, height: 768 });
    await loadStand(en, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
    await positionAtGap(en, 440, 'p1');
    await backHeavy(en);
    await actionBecomes(en, 'player', KEY);
    await expect(en.locator('#player-technique')).toContainText('LASH BACKHAND');
    await shotWhen(en, async () => (await attr(en, 'player-cel')) === 'active', 'backhand-contact-1366x768-en.png');
    await actionClears(en, 'player');
  } finally {
    await en.close();
  }
  expect(errors).toEqual([]);
});

test('the body-line contact stays framed across required viewports, orientation change and 200% zoom (#1186)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport sweep on desktop');
  test.setTimeout(480_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const viewports: ReadonlyArray<readonly [number, number]> = [
    [320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080],
  ];
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await positionAtGap(page, 440, 'p1');
    await waitFightersIdle(page);
    await backHeavy(page);
    await actionBecomes(page, 'player', KEY);
    await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'active',
      `backhand-active-${width}x${height}-ru.png`);
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena box`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await actionClears(page, 'player');
    await waitFightersIdle(page);
  }
  // 200% zoom equivalent on the same open page (1366x768 at 200%).
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await positionAtGap(page, 440, 'p1');
  await waitFightersIdle(page);
  await backHeavy(page);
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'active',
    'backhand-active-683x384-200pct-zoom-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('mobile touch panel holds Back and taps Heavy with real fingers at the game camera (#1186)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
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
  await expect(control('heavy')).toBeVisible();
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (inputName: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(inputName).boundingBox();
    expect(target, `${inputName} touch control has a box`).not.toBeNull();
    expect(target!.width, `${inputName} width >= 44`).toBeGreaterThanOrEqual(44);
    expect(target!.height, `${inputName} height >= 44`).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(({ x, y, input }) => !!document.elementFromPoint(x, y)?.closest(`[data-input="${input}"]`), {
      x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, input: inputName,
    }), `${inputName} is reachable at its center`).toBe(true);
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };

  const walkTouchTo = async (target: number) => {
    for (let i = 0; i < 80; i++) {
      const g = await gap(page);
      if (Math.abs(g - target) <= 14) break;
      const meX = Number(await attr(page, 'player-x')), otherX = Number(await attr(page, 'worker-x'));
      const c = await center(otherX > meX ? 'right' : 'left', 100 + i);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c] });
      await page.clock.runFor(40);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.clock.runFor(40);
    }
    await page.clock.runFor(200);
  };

  const touchBackHeavy = async (idBase: number) => {
    const backName = Number(await attr(page, 'player-facing')) === -1 ? 'right' : 'left';
    const backPoint = await center(backName, idBase);
    const heavyPoint = await center('heavy', idBase + 1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [backPoint] });
    await page.clock.runFor(60);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [backPoint, heavyPoint] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [backPoint] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  await walkTouchTo(440);
  await waitFightersIdle(page);
  const hp0 = await hpNow(page, 'worker');
  await touchBackHeavy(300);
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'active', 'touch-backhand-active-360x800-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'touch Back + Heavy lands one -14 contact').toBe(hp0 - 14);
  expect(errors).toEqual([]);
});

test('public Versus CPU, active Free Practice CPU and real Story service/dressing-room start Lash Backhand on both difficulties (#1186)', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'CPU entry points on desktop');
  test.setTimeout(900_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // 1. Public Versus Against CPU on Street: named angelika CPU starts Lash Backhand on a whiffed torso-line strike.
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street' });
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

  const versus = await driveOpeningsUntilBackhand(page, 'worker');
  expect(versus.started, `public Versus CPU started Lash Backhand after ${versus.whiffs} whiffed openings`).toBe(true);
  expect(versus.startGap).toBeGreaterThanOrEqual(345);
  expect(versus.startGap).toBeLessThanOrEqual(575);
  const versusHp = await hpNow(page, 'player');
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'active',
    'versus-cpu-backhand-1366x768-ru.png');
  expect(versusHp - await minTargetHpDuringAction(page, 'worker', versusHp), 'Versus CPU backhand lands one heavy hit').toBe(14);

  // 2. Active Free Practice CPU dummy Angelika on practice.html.
  await page.goto(`${origin}/practice.html?renderScale=0.5`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-26T11:00:00Z'));
  const openFreeSetup = async () => {
    if ((await attr(page, 'practice-mode')) !== 'free') {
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
  await openFreeSetup();
  const setup = page.locator('#practice-free-setup');
  await setup.locator('[data-player="boxer"]').click();
  await setup.locator('[data-dummy="angelika"]').click();
  await setup.locator('[data-mode="cpu"]').click();
  await page.clock.runFor(60);
  if (await page.locator('#practice-free-setup').isVisible()) await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await arena(page).focus();

  const free = await driveOpeningsUntilBackhand(page, 'worker', 2400);
  expect(free.started, `active Free Practice CPU started Lash Backhand after ${free.whiffs} whiffed openings`).toBe(true);
  const freeHp = await hpNow(page, 'player');
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'active',
    'free-practice-cpu-backhand-1366x768-ru.png');
  expect(freeHp - await minTargetHpDuringAction(page, 'worker', freeHp), 'Free Practice CPU backhand lands one heavy hit').toBe(14);
  expect(errors).toEqual([]);

  // 3. Real Story service chapter at dressing-room on Warmup and Street.
  for (const difficulty of ['warmup', 'street'] as const) {
    const story = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    try {
      const storyErrors: string[] = []; story.on('pageerror', error => storyErrors.push(error.message));
      await story.addInitScript(diff => {
        localStorage.setItem('mu-boxer.settings', JSON.stringify({
          version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
          dev: { showHitboxes: false, combatCameraEnabled: true },
          controls: { keyboard: { p1: { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] } } },
        }));
        localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'service' }));
      }, difficulty);
      await story.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
      await story.goto(`${origin}/game.html?lang=ru&renderScale=0.5`);
      await story.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
      await story.locator('#continue').click();
      await expect(story.locator('#game-scene')).toHaveAttribute('data-scene', 'service');
      await skipIntro(story);
      await expect(story.locator('body')).toHaveAttribute('data-screen', 'fight');
      await expect(story.locator('body')).toHaveAttribute('data-stage', 'service');
      await expect(story.locator('body')).toHaveAttribute('data-arena', 'dressing-room');
      await expect(story.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
      await expect(arena(story)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
      await expect(arena(story)).toHaveAttribute('data-arena', 'dressing-room');
      await story.clock.runFor(1800);
      await waitPhase(story, 'fighting');
      await arena(story).focus();

      const drive = await driveOpeningsUntilBackhand(story, 'worker');
      expect(drive.started, `Story ${difficulty} named Angelika CPU starts Lash Backhand after ${drive.whiffs} whiffs`).toBe(true);
      const storyHp = await hpNow(story, 'player');
      await shotWhen(story, async () => (await attr(story, 'worker-action')) === KEY && (await attr(story, 'worker-cel')) === 'active',
        `story-service-${difficulty}-backhand-1366x768-ru.png`, 500);
      expect(storyHp - await minTargetHpDuringAction(story, 'worker', storyHp), `Story ${difficulty}: backhand lands one contact at difficulty scale`).toBe(backDamageOn(difficulty));
      expect(storyErrors).toEqual([]);
    } finally {
      await story.close();
    }
  }
});
