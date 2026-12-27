import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';

/**
 * Angelika's Starlight Entrance «Звёздный выход» (#1184) on the real browser
 * fight surfaces at the game camera: real keyboard Back → Forward + Rear Kick
 * with both lapel-grip beats, the opaque lining-star reveal, the local forward
 * flash, the eye-level blind orbit following target movement and a side-change
 * dash, expiration and recovery; public two-human Versus both facings,
 * standing/crouching guard blocks at the actual contact, out-of-range whiff and
 * interrupted startup; remapped keyboard, standard pad and real multi-touch;
 * named `angelika` CPU exchanges on Story `service` (`dressing-room`) Warmup and
 * Street, public Versus CPU and active Free Practice CPU; responsive viewports.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1184');
mkdirSync(shots, { recursive: true });
test.use({ video: 'off' });

const KEY = 'angelikaStarlight';

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const hpText = page.locator(`#${seat}-hp`);
  if ((await hpText.count()) > 0) return Number((await hpText.innerText()).split('/')[0]!.trim());
  throw new Error(`no HP readout for ${seat}`);
};

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['KeyI'], dodge: ['KeyU'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'], jump: ['Digit6'], dodge: ['Digit7'] };

interface SettingsOptions { locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street'; p1RearKick?: string[]; }

function settings(page: Page, options: SettingsOptions = {}): Promise<void> {
  const locale = options.locale ?? 'ru';
  const difficulty = options.difficulty ?? 'street';
  const p1 = { ...P1_KEYS, ...(options.p1RearKick ? { rearKick: options.p1RearKick } : {}) };
  return page.addInitScript(({ locale, difficulty, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
    localStorage.removeItem('mu-boxer.campaign');
  }, { locale, difficulty, p1, p2: P2_KEYS }).then(() => undefined);
}

/** Pins the host's per-round boundary seed draw (`roundSeed`) to the value; every other Math.random consumer stays real. */
function pinRoundSeed(page: Page, seed = 4): Promise<void> {
  return page.addInitScript(seedValue => {
    const real = Math.random.bind(Math);
    Math.random = () => {
      if ((new Error().stack ?? '').includes('roundSeed')) return seedValue / 4294967296;
      return real();
    };
  }, seed).then(() => undefined);
}

const clockPaused = new WeakSet<Page>();
async function pauseClock(page: Page): Promise<void> {
  if (!clockPaused.has(page)) {
    await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
    clockPaused.add(page);
  }
}

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 240 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: SettingsOptions = {}): Promise<void> {
  await settings(page, options);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toBeVisible({ timeout: 20_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  clockPaused.add(page);
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await page.goto(`${origin}/game.html?lang=ru`);
  await pauseClock(page);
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
  for (let i = 0; i < 240; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function tap(page: Page, key: string, down = 36, after = 32): Promise<void> {
  await page.keyboard.down(key);
  await page.clock.runFor(down);
  await page.keyboard.up(key);
  await page.clock.runFor(after);
}

/** Relative Back → Forward + Rear Kick through the real keyboard recognizer on either seat. */
async function starlightChord(page: Page, seat: 'p1' | 'p2' = 'p1', options: { kick?: string } = {}): Promise<void> {
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await attr(page, `${meSlot}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing) : ((await num(page, `${otherSlot}-x`)) >= (await num(page, `${meSlot}-x`)) ? 1 : -1);
  const back = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const forward = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const kick = options.kick ?? (seat === 'p1' ? 'KeyM' : 'Digit4');
  await tap(page, back, 36, 36);
  await tap(page, forward, 36, 28);
  await tap(page, kick, 30, 0);
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 14): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 420; i++) {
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
    await page.clock.runFor(20);
    await page.keyboard.up(key);
    await page.clock.runFor(32);
  }
  await page.clock.runFor(200);
  const g = await gap(page);
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 40);
  return g;
}

async function waitFightersIdle(page: Page): Promise<void> {
  for (let i = 0; i < 320; i++) {
    const busy = (await attr(page, 'player-action')) !== '' || (await attr(page, 'worker-action')) !== ''
      || (await attr(page, 'player-reaction')) !== '' || (await attr(page, 'worker-reaction')) !== ''
      || Number(await attr(page, 'player-stop')) > 0 || Number(await attr(page, 'worker-stop')) > 0;
    if (!busy) { await page.clock.runFor(120); return; }
    await page.clock.runFor(24);
  }
  throw new Error('fighters did not return to idle');
}

async function actionBecomes(page: Page, slot: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 160; i++) {
    if ((await attr(page, `${slot}-action`)) === (value ?? '')) return;
    await page.clock.runFor(12);
  }
  expect(await attr(page, `${slot}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, slot: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 420 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${slot}-action`)).toBe('');
}

async function waitReuseReady(page: Page): Promise<void> {
  await page.clock.runFor(1900);
  await waitFightersIdle(page);
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 800): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await page.screenshot({ path: path.join(shots, file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

const shot = (page: Page, file: string): Promise<void> => page.screenshot({ path: path.join(shots, file) }).then(() => undefined);

/** Samples the live fight canvas: local flash stays bounded instead of a full-screen whiteout. */
async function canvasLight(page: Page): Promise<{ whiteFraction: number; borderLum: number; starPixels: number }> {
  return arena(page).evaluate(el => {
    const canvas = el as HTMLCanvasElement;
    const c = canvas.getContext('2d')!;
    const data = c.getImageData(0, 0, canvas.width, canvas.height).data;
    let total = 0, white = 0, borderSum = 0, borderN = 0, starPixels = 0;
    for (let y = 0; y < canvas.height; y += 2) {
      for (let x = 0; x < canvas.width; x += 2) {
        const i = (y * canvas.width + x) * 4;
        const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
        const lum = (r + g + b) / 3;
        total++;
        if (r > 248 && g > 248 && b > 248) white++;
        if (r >= g && g >= b && Math.min(r, g, b) > 180 && r - g < 30 && g - b < 60) starPixels++;
        if (x < canvas.width * 0.12 || x > canvas.width * 0.88 || y < canvas.height * 0.1 || y > canvas.height * 0.32) {
          borderSum += lum; borderN++;
        }
      }
    }
    return { whiteFraction: white / total, borderLum: borderSum / borderN, starPixels };
  });
}

interface HeldKeys { held: Set<string> }
async function setHeld(page: Page, state: HeldKeys, wanted: readonly string[]): Promise<void> {
  for (const key of [...state.held]) if (!wanted.includes(key)) { await page.keyboard.up(key); state.held.delete(key); }
  for (const key of wanted) if (!state.held.has(key)) { await page.keyboard.down(key); state.held.add(key); }
}
async function releaseHeld(page: Page, state: HeldKeys): Promise<void> {
  await setHeld(page, state, []);
}

/**
 * Drives a named production Angelika CPU opening with real keyboard only:
 * waits while she closes to the outer band, walks the human Boxer into the
 * measured outer band, then whiffs a neutral Heavy so the spent strike opens
 * her recovery window. The policy itself selects Starlight from that legal
 * opening on the pinned seed.
 */
async function driveCpuStarlight(page: Page, maxSteps = 1600): Promise<{ started: boolean; startGap: number; whiffs: number }> {
  const keys: HeldKeys = { held: new Set() };
  let lastHeavy = -100, whiffs = 0;
  try {
    for (let step = 0; step < maxSteps; step++) {
      if ((await attr(page, 'phase')) !== 'fighting') break;
      if ((await attr(page, 'worker-action')) === KEY) return { started: true, startGap: await gap(page), whiffs };
      const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
      const g = Math.abs(wx - px);
      const busy = (await attr(page, 'player-action')) !== '' || (await attr(page, 'worker-action')) !== ''
        || (await attr(page, 'player-reaction')) !== '' || (await attr(page, 'worker-reaction')) !== ''
        || (await num(page, 'player-y')) > 0 || (await num(page, 'player-stop')) > 0 || (await num(page, 'worker-stop')) > 0;
      if (busy) {
        await releaseHeld(page, keys);
        await page.clock.runFor(8);
        continue;
      }
      if (g > 412) {
        await releaseHeld(page, keys);
        await page.clock.runFor(8);
      } else if (g > 350) {
        await setHeld(page, keys, [wx > px ? 'KeyD' : 'KeyA']);
        await page.clock.runFor(8);
      } else {
        await releaseHeld(page, keys);
        if (step - lastHeavy >= 10) {
          lastHeavy = step; whiffs++;
          await page.keyboard.down('KeyK');
          await page.clock.runFor(24);
          await page.keyboard.up('KeyK');
        }
        await page.clock.runFor(8);
      }
    }
  } finally {
    await releaseHeld(page, keys);
  }
  return { started: (await attr(page, 'worker-action')) === KEY, startGap: await gap(page), whiffs };
}

/** Opens the real Story service encounter at dressing-room on the requested difficulty. */
async function openStoryPage(browser: Browser, difficulty: 'warmup' | 'street', seed = 4): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await pinRoundSeed(page, seed);
  await page.addInitScript(({ diff, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'service' }));
  }, { diff: difficulty, p1: P1_KEYS, p2: P2_KEYS });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await expect(page.locator('#continue')).toBeVisible({ timeout: 10_000 });
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'service');
  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'service');
  await expect(page.locator('body')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
  return page;
}

test('DEV stand at game camera: real keyboard Starlight Entrance shows both lapel grips, clipped stars, local flash, blind orbit, expiry and recovery (#1184)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera flow on desktop');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await positionAtGap(page, 280, 'p1');
  await waitFightersIdle(page);
  const hpPlayer0 = await hpNow(page, 'player'), hpWorker0 = await hpNow(page, 'worker');
  const baselineLight = await canvasLight(page);

  await starlightChord(page, 'p1');
  await actionBecomes(page, 'player', KEY);
  await expect(page.locator('#player-technique')).toContainText('ЗВЁЗДНЫЙ ВЫХОД');

  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'windup'
    && (await num(page, 'player-action-time')) >= 0.05 && (await num(page, 'player-action-time')) < 0.14,
  'starlight-grip-ready-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'windup'
    && (await num(page, 'player-action-time')) >= 0.19 && (await num(page, 'player-action-time')) < 0.27,
  'starlight-grip-tension-1366x768-ru.png');
  const windupLight = await canvasLight(page);
  expect(windupLight.starPixels - baselineLight.starPixels, 'the closed ready windup draws no stars over the robe').toBeLessThanOrEqual(6);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'settle'
    && (await num(page, 'player-action-time')) >= 0.32 && (await num(page, 'player-action-time')) < 0.36,
  'starlight-reveal-open-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'settle'
    && (await num(page, 'player-action-time')) >= 0.36 && (await num(page, 'player-action-time')) < 0.40,
  'starlight-stars-spinup-1366x768-ru.png');
  const revealLight = await canvasLight(page);
  expect(revealLight.starPixels - baselineLight.starPixels, 'the procedural star layer paints warm stars inside the opened lining').toBeGreaterThan(12);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'active'
    && (await num(page, 'player-action-time')) >= 0.47 && (await num(page, 'player-action-time')) < 0.52
    && (await attr(page, 'worker-blind')) !== '',
  'starlight-flash-release-1366x768-ru.png');
  const flashLight = await canvasLight(page);
  expect(flashLight.whiteFraction, 'the released flash stays local rather than whiteing out the frame').toBeLessThan(0.45);
  expect(Math.abs(flashLight.borderLum - baselineLight.borderLum), 'the far frame border is not washed out by the local flash').toBeLessThan(14);
  const blind = Number(await attr(page, 'worker-blind'));
  expect(blind, 'the open target receives the timed blind status').toBeGreaterThan(0.7);
  expect(blind, 'one release applies at most the 0.9 s window').toBeLessThanOrEqual(0.9);
  expect(await hpNow(page, 'worker'), 'Starlight applies zero direct damage').toBe(hpWorker0);
  expect(await hpNow(page, 'player')).toBe(hpPlayer0);
  expect(await attr(page, 'worker-reaction'), 'no hit reaction is applied').toBe('');

  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'settle'
    && (await num(page, 'player-action-time')) >= 0.53 && (await num(page, 'player-action-time')) < 0.65
    && (await attr(page, 'worker-blind')) !== '',
  'starlight-contact-blind-1366x768-ru.png');
  expect(await attr(page, 'worker-reaction'), 'the contact beat keeps the target out of a hit reaction').toBe('');

  // Closing grip rides the same open robe, then recovery returns to the reused idle stance.
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY
    && (await num(page, 'player-action-time')) >= 0.79 && (await num(page, 'player-action-time')) < 0.87,
  'starlight-grip-closing-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'recovery',
    'starlight-recovery-idle-1366x768-ru.png');
  await actionClears(page, 'player');
  for (let i = 0; i < 320 && (await attr(page, 'worker-blind')) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-blind'), 'the blind status expires on its own').toBe('');
  await waitFightersIdle(page);
  expect(await hpNow(page, 'worker'), 'zero direct damage from Starlight through expiry').toBe(hpWorker0);
  await shot(page, 'starlight-post-blind-recovery-1366x768-ru.png');
  expect(errors).toEqual([]);
});

test('public two-human Versus: both facings, standing and crouching guard blocks at contact, out-of-range whiff and interrupted startup (#1184)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public two-human Versus on desktop');
  test.setTimeout(480_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  // P1 Angelika facing right vs Boxer: clean reveal, flash + blind.
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 280, 'p1');
  await waitFightersIdle(page);
  const hpP1Boxer = await hpNow(page, 'worker');
  await starlightChord(page, 'p1');
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'settle'
    && (await num(page, 'player-action-time')) >= 0.33 && (await num(page, 'player-action-time')) < 0.39,
  'versus-p1-starlight-reveal-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'active'
    && (await attr(page, 'worker-blind')) !== '',
  'versus-p1-starlight-flash-blind-1366x768-ru.png');
  expect(Number(await attr(page, 'worker-blind')), 'the open Boxer receives the timed blind window').toBeGreaterThan(0.7);
  expect(await hpNow(page, 'worker'), 'clean P1 flash deals no damage').toBe(hpP1Boxer);
  // Real P2 keyboard: the blinded Boxer moves away, then dashes through Angelika while blind.
  for (let i = 0; i < 80 && Number(await attr(page, 'worker-stop')) > 0; i++) await page.clock.runFor(8);
  const boxerBeforeMove = await num(page, 'worker-x');
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(48);
  await page.keyboard.up('ArrowRight');
  await page.clock.runFor(24);
  expect(await num(page, 'worker-x'), 'the blinded Boxer keeps manual movement').toBeGreaterThan(boxerBeforeMove + 8);
  expect(await attr(page, 'worker-blind'), 'the target is still blind after movement').not.toBe('');
  await shot(page, 'versus-p1-starlight-blind-orbit-moved-1366x768-ru.png');
  await page.keyboard.down('ArrowLeft');
  await page.clock.runFor(16);
  await page.keyboard.down('Digit7');
  await page.clock.runFor(24);
  await page.keyboard.up('Digit7');
  await page.keyboard.up('ArrowLeft');
  for (let i = 0; i < 120 && ((await attr(page, 'worker-dash')) !== '' || (await num(page, 'worker-x')) >= (await num(page, 'player-x'))); i++) await page.clock.runFor(8);
  await page.clock.runFor(20);
  expect(await num(page, 'worker-x'), 'the blinded target crossed to the other side of Angelika').toBeLessThan(await num(page, 'player-x'));
  expect(await attr(page, 'worker-blind'), 'the target is still blind during the side change').not.toBe('');
  expect(await attr(page, 'worker-facing'), 'automatic facing tracking stays suspended while blind').toBe('-1');
  await shot(page, 'versus-p1-starlight-blind-orbit-side-change-1366x768-ru.png');
  await actionClears(page, 'player');
  for (let i = 0; i < 420 && (await attr(page, 'worker-blind')) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-blind'), 'the blind status expires').toBe('');
  await page.clock.runFor(40);
  expect(await attr(page, 'worker-facing'), 'automatic tracking returns after the blind status ends').toBe('1');
  await waitFightersIdle(page);
  // The flash reuse cooldown refuses an immediate repeat, leaving the defender a usable turn.
  await starlightChord(page, 'p1');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the 1.8 s reuse cooldown refuses a back-to-back flash').not.toBe(KEY);
  await waitFightersIdle(page);
  await waitReuseReady(page);

  // Standing guard on real P2 keyboard: visual block response at contact, no blind timer, no damage.
  await positionAtGap(page, 280, 'p1');
  await waitFightersIdle(page);
  const hpStandGuard = await hpNow(page, 'worker');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(120);
  expect(await attr(page, 'worker-blocking')).toBe('true');
  await starlightChord(page, 'p1');
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'worker-blocking')) === 'true'
    && (await num(page, 'player-action-time')) >= 0.53 && (await num(page, 'player-action-time')) < 0.72
    && (await attr(page, 'worker-blind')) === '',
  'versus-standing-guard-blocks-starlight-1366x768-ru.png');
  expect(await attr(page, 'worker-blind'), 'a legal standing guard at contact never starts the blind timer').toBe('');
  expect(await hpNow(page, 'worker'), 'a legal standing guard takes no damage').toBe(hpStandGuard);
  expect(await num(page, 'player-x')).toBeGreaterThan(0);
  await actionClears(page, 'player');
  await page.keyboard.up('Digit5');
  await waitFightersIdle(page);
  await waitReuseReady(page);

  // Crouching guard on real P2 keyboard: also a legal guard at this mid-level flash contact.
  await positionAtGap(page, 280, 'p1');
  await waitFightersIdle(page);
  const hpCrouchGuard = await hpNow(page, 'worker');
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(120);
  await starlightChord(page, 'p1');
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'worker-blocking')) === 'true'
    && (await num(page, 'player-action-time')) >= 0.53 && (await num(page, 'player-action-time')) < 0.72
    && (await attr(page, 'worker-blind')) === '',
  'versus-crouching-guard-blocks-starlight-1366x768-ru.png');
  expect(await attr(page, 'worker-blind'), 'a legal crouching guard never starts the blind timer').toBe('');
  expect(await hpNow(page, 'worker'), 'a legal crouching guard takes no damage').toBe(hpCrouchGuard);
  await actionClears(page, 'player');
  await page.keyboard.up('Digit5');
  await page.keyboard.up('ArrowDown');
  await waitFightersIdle(page);
  await waitReuseReady(page);

  // Out-of-range flash: no blind applied outside the front-only volume.
  await positionAtGap(page, 520, 'p1', 18);
  await waitFightersIdle(page);
  const hpFar = await hpNow(page, 'worker');
  await starlightChord(page, 'p1');
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'active',
  'versus-starlight-out-of-range-whiff-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'worker-blind'), 'out-of-range flash leaves the rival sighted').toBe('');
  expect(await hpNow(page, 'worker')).toBe(hpFar);
  await waitFightersIdle(page);
  await waitReuseReady(page);

  // A real P2 longer attack interrupts the lapel grip before release and spends no cooldown.
  await positionAtGap(page, 280, 'p1');
  await waitFightersIdle(page);
  await starlightChord(page, 'p1');
  await actionBecomes(page, 'player', KEY);
  for (let i = 0; i < 80 && ((await num(page, 'player-action-time')) < 0.03 || (await num(page, 'player-action-time')) > 0.10); i++) await page.clock.runFor(4);
  await page.keyboard.down('Digit4');
  await page.clock.runFor(24);
  await page.keyboard.up('Digit4');
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) === KEY; i++) await page.clock.runFor(8);
  expect(await attr(page, 'player-action'), 'the rival longer attack interrupts the lapel grip before release').not.toBe(KEY);
  expect(await attr(page, 'worker-blind'), 'an interrupted grip blinds nobody').toBe('');
  await shot(page, 'versus-starlight-interrupted-startup-1366x768-ru.png');
  await waitFightersIdle(page);
  await page.clock.runFor(300);
  await starlightChord(page, 'p1');
  await actionBecomes(page, 'player', KEY);
  expect(await attr(page, 'player-action'), 'the interrupted start spends no reuse cooldown').toBe(KEY);
  await actionClears(page, 'player');
  await waitFightersIdle(page);

  // P2 Angelika facing left vs P1 Boxer: mirrored grip, reveal, flash and blind orbit.
  await openVersusTwoHuman(page, 'boxer', 'angelika');
  await positionAtGap(page, 280, 'p2');
  await waitFightersIdle(page);
  expect(await attr(page, 'worker-facing'), 'P2 Angelika starts facing left').toBe('-1');
  const hpP1 = await hpNow(page, 'player');
  const versusBase = await canvasLight(page);
  await starlightChord(page, 'p2');
  await actionBecomes(page, 'worker', KEY);
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'windup'
    && (await num(page, 'worker-action-time')) >= 0.05 && (await num(page, 'worker-action-time')) < 0.13,
  'versus-p2-facing-left-starlight-grip-ready-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'windup'
    && (await num(page, 'worker-action-time')) >= 0.19 && (await num(page, 'worker-action-time')) < 0.27,
  'versus-p2-facing-left-starlight-grip-tension-1366x768-ru.png');
  const versusWindup = await canvasLight(page);
  expect(versusWindup.starPixels - versusBase.starPixels, 'mirrored closed ready windup draws no stars over the robe').toBeLessThanOrEqual(6);
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'settle'
    && (await num(page, 'worker-action-time')) >= 0.35 && (await num(page, 'worker-action-time')) < 0.40,
  'versus-p2-facing-left-starlight-reveal-1366x768-ru.png');
  const versusReveal = await canvasLight(page);
  expect(versusReveal.starPixels - versusBase.starPixels, 'mirrored open robe still shows its clipped star field').toBeGreaterThan(5);
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'active'
    && (await attr(page, 'player-blind')) !== '',
  'versus-p2-facing-left-starlight-flash-blind-1366x768-ru.png');
  expect(Number(await attr(page, 'player-blind')), 'left-facing P2 flash blinds the open target').toBeGreaterThan(0.7);
  expect(await hpNow(page, 'player'), 'left-facing P2 flash deals no damage').toBe(hpP1);
  await actionClears(page, 'worker');
  expect(errors).toEqual([]);
});

test('remapped Rear Kick, pause guide, English HUD and emulated standard pad run Starlight Entrance (#1184)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'remapped keyboard, guide and pad on desktop');
  test.setTimeout(360_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  // Remapped Rear Kick KeyH: unbound KeyM refuses the chord, KeyH starts it.
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' }, { p1RearKick: ['KeyH'] });
  await positionAtGap(page, 280, 'p1');
  await waitFightersIdle(page);
  await starlightChord(page, 'p1', { kick: 'KeyM' });
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the unbound default Rear Kick key refuses the chord').not.toBe(KEY);
  await waitFightersIdle(page);
  const hp0 = await hpNow(page, 'worker');
  await starlightChord(page, 'p1', { kick: 'KeyH' });
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'worker-blind')) !== '',
    'remapped-starlight-blind-1366x768-ru.png');
  expect(await hpNow(page, 'worker'), 'remapped chord applies the blind with zero damage').toBe(hp0);
  await actionClears(page, 'player');
  await waitFightersIdle(page);

  // Pause guide names «Звёздный выход» with the remapped Rear Kick key.
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = page.locator('#guide-list .guide-item').filter({ hasText: 'Звёздный выход' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('H');
  await shot(page, 'starlight-pause-guide-1366x768-ru.png');

  // English HUD technique readout.
  const en = await page.context().newPage();
  try {
    await en.setViewportSize({ width: 1366, height: 768 });
    await loadStand(en, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
    await positionAtGap(en, 280, 'p1');
    await waitFightersIdle(en);
    await starlightChord(en, 'p1');
    await actionBecomes(en, 'player', KEY);
    await expect(en.locator('#player-technique')).toContainText('STARLIGHT ENTRANCE');
    await shotWhen(en, async () => (await attr(en, 'player-action')) === KEY && (await attr(en, 'worker-blind')) !== '',
      'starlight-blind-1366x768-en.png');
    await actionClears(en, 'player');
  } finally {
    await en.close();
  }

  // API-emulated standard pad: D-pad Left (14) → D-pad Right (15) + Rear Kick (3).
  const padPage = await page.context().newPage();
  try {
    await padPage.setViewportSize({ width: 1366, height: 768 });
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
      };
    });
    await loadStand(padPage, { p1: 'angelika', p2: 'boxer' });
    const setPad = (button: number, pressed: boolean): Promise<void> => padPage.evaluate(({ button, pressed }) => {
      (window as unknown as { __pads: { setButton(s: number, b: number, p: boolean): void } }).__pads.setButton(0, button, pressed);
    }, { button, pressed });
    for (let attempt = 0; attempt < 3 && !(await padPage.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
      await setPad(0, true);
      await padPage.clock.runFor(80);
      await setPad(0, false);
      await padPage.clock.runFor(80);
    }
    await positionAtGap(padPage, 280, 'p1');
    await waitFightersIdle(padPage);
    const padHp0 = await hpNow(padPage, 'worker');
    await setPad(14, true);
    await padPage.clock.runFor(40);
    await setPad(14, false);
    await padPage.clock.runFor(40);
    await setPad(15, true);
    await padPage.clock.runFor(40);
    await setPad(3, true);
    await padPage.clock.runFor(30);
    await setPad(3, false);
    await setPad(15, false);
    await actionBecomes(padPage, 'player', KEY);
    await shotWhen(padPage, async () => (await attr(padPage, 'player-action')) === KEY && (await attr(padPage, 'worker-blind')) !== '',
      'pad-starlight-blind-1366x768-ru.png');
    expect(await hpNow(padPage, 'worker'), 'pad chord applies the blind with zero damage').toBe(padHp0);
    await actionClears(padPage, 'player');
  } finally {
    await padPage.close();
  }
  expect(errors).toEqual([]);
});

test('named angelika CPU on Story service/dressing-room Warmup and Street: deterministic start, guard block on the cue, clean flash blind, preserved input and action after (#1184)', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on the desktop project');
  test.setTimeout(900_000);

  for (const difficulty of ['warmup', 'street'] as const) {
    // Exchange A: guard held on the readable cue blocks at contact; the blind timer never starts.
    const guardPage = await openStoryPage(browser, difficulty);
    try {
      const errors: string[] = [];
      guardPage.on('pageerror', error => errors.push(error.message));
      const hp0 = await hpNow(guardPage, 'player');
      const guard0 = await num(guardPage, 'player-guard');
      const drive = await driveCpuStarlight(guardPage);
      expect(drive.started, `Story ${difficulty}: production angelika CPU starts Starlight Entrance`).toBe(true);
      expect(drive.startGap, `Story ${difficulty}: CPU start sits in the measured outer band`).toBeGreaterThan(282);
      expect(drive.startGap).toBeLessThanOrEqual(389);
      await guardPage.keyboard.down('KeyL');
      await shotWhen(guardPage, async () => (await attr(guardPage, 'worker-action')) === KEY && (await attr(guardPage, 'worker-cel')) === 'windup'
        && (await num(guardPage, 'worker-action-time')) >= 0.05 && (await num(guardPage, 'worker-action-time')) < 0.14,
      `story-service-${difficulty}-cpu-starlight-cue-1366x768-ru.png`);
      await shotWhen(guardPage, async () => (await attr(guardPage, 'worker-action')) === KEY && (await attr(guardPage, 'worker-cel')) === 'settle'
        && (await num(guardPage, 'worker-action-time')) >= 0.32 && (await num(guardPage, 'worker-action-time')) < 0.39,
      `story-service-${difficulty}-cpu-starlight-reveal-1366x768-ru.png`);
      await shotWhen(guardPage, async () => (await attr(guardPage, 'worker-action')) === KEY && (await attr(guardPage, 'player-block')) === 'high'
        && (await num(guardPage, 'worker-action-time')) >= 0.53 && (await num(guardPage, 'worker-action-time')) < 0.74
        && (await attr(guardPage, 'player-blind')) === '',
      `story-service-${difficulty}-cpu-starlight-guard-block-1366x768-ru.png`);
      expect(await attr(guardPage, 'player-blind'), `Story ${difficulty}: blocking on cue never starts the blind timer`).toBe('');
      expect(await hpNow(guardPage, 'player'), `Story ${difficulty}: blocked CPU flash deals no damage`).toBe(hp0);
      expect(await num(guardPage, 'player-guard'), `Story ${difficulty}: blocked flash costs no guard meter`).toBe(guard0);
      await guardPage.keyboard.up('KeyL');
      await actionClears(guardPage, 'worker');
      await waitFightersIdle(guardPage);
      await tap(guardPage, 'KeyJ', 26, 16);
      for (let i = 0; i < 80 && (await attr(guardPage, 'player-action')) === ''; i++) await guardPage.clock.runFor(8);
      expect(await attr(guardPage, 'player-action'), `Story ${difficulty}: the human has a usable turn after the blocked flash`).not.toBe('');
      expect(errors).toEqual([]);
    } finally {
      await guardPage.close();
    }

    // Exchange B: a clean CPU flash blinds the open Boxer; preserved input acts during and after the status.
    const blindPage = await openStoryPage(browser, difficulty);
    try {
      const errors: string[] = [];
      blindPage.on('pageerror', error => errors.push(error.message));
      const hp0 = await hpNow(blindPage, 'player');
      const drive = await driveCpuStarlight(blindPage);
      expect(drive.started, `Story ${difficulty}: second exchange CPU starts Starlight Entrance`).toBe(true);
      await shotWhen(blindPage, async () => (await attr(blindPage, 'worker-action')) === KEY && (await attr(blindPage, 'worker-cel')) === 'settle'
        && (await num(blindPage, 'worker-action-time')) >= 0.32 && (await num(blindPage, 'worker-action-time')) < 0.39,
      `story-service-${difficulty}-cpu-starlight-reveal-clean-1366x768-ru.png`);
      await shotWhen(blindPage, async () => (await attr(blindPage, 'worker-action')) === KEY && (await attr(blindPage, 'worker-cel')) === 'active'
        && (await attr(blindPage, 'player-blind')) !== '',
      `story-service-${difficulty}-cpu-starlight-flash-blind-1366x768-ru.png`);
      expect(Number(await attr(blindPage, 'player-blind')), `Story ${difficulty}: open target is blinded for 0.9 s`).toBeGreaterThan(0.7);
      expect(await hpNow(blindPage, 'player'), `Story ${difficulty}: clean CPU flash deals no damage`).toBe(hp0);
      for (let i = 0; i < 80 && Number(await attr(blindPage, 'player-stop')) > 0; i++) await blindPage.clock.runFor(8);
      expect(await attr(blindPage, 'player-blind'), `Story ${difficulty}: still blind for the preserved-input check`).not.toBe('');
      await tap(blindPage, 'KeyJ', 26, 8);
      for (let i = 0; i < 80 && (await attr(blindPage, 'player-action')) === ''; i++) await blindPage.clock.runFor(8);
      expect(await attr(blindPage, 'player-action'), `Story ${difficulty}: the human keeps manual attacks while blind`).not.toBe('');
      await shot(blindPage, `story-service-${difficulty}-cpu-starlight-blind-input-1366x768-ru.png`);
      await actionClears(blindPage, 'player');
      for (let i = 0; i < 420 && (await attr(blindPage, 'player-blind')) !== ''; i++) await blindPage.clock.runFor(16);
      expect(await attr(blindPage, 'player-blind'), `Story ${difficulty}: the blind status expires`).toBe('');
      await blindPage.keyboard.down('KeyL');
      for (let i = 0; i < 100 && !['high', 'low'].includes(await attr(blindPage, 'player-block')); i++) await blindPage.clock.runFor(8);
      expect(['high', 'low'], `Story ${difficulty}: the sighted human can still raise guard after the flash`).toContain(await attr(blindPage, 'player-block'));
      await shot(blindPage, `story-service-${difficulty}-cpu-starlight-post-blind-guard-1366x768-ru.png`);
      await blindPage.keyboard.up('KeyL');
      expect(errors).toEqual([]);
    } finally {
      await blindPage.close();
    }
  }
});

/**
 * Keeps the human Boxer in the outer band with real movement, back dodge and
 * whiffed neutral Heavy openings until the active Free Practice CPU Angelika
 * selects Starlight Entrance on its own. Never writes positions or actions.
 */
async function driveFreeCpuStarlight(page: Page, maxSteps = 1400): Promise<{ started: boolean; startGap: number; whiffs: number; dodges: number }> {
  const keys: HeldKeys = { held: new Set() };
  let lastWhiff = -100, lastDodge = -100, whiffs = 0, dodges = 0;
  try {
    for (let step = 0; step < maxSteps; step++) {
      if ((await attr(page, 'phase')) !== 'fighting') break;
      if ((await attr(page, 'worker-action')) === KEY) return { started: true, startGap: await gap(page), whiffs, dodges };
      const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
      const g = Math.abs(wx - px);
      const busy = (await attr(page, 'player-action')) !== '' || (await attr(page, 'worker-action')) !== ''
        || (await attr(page, 'player-reaction')) !== '' || (await attr(page, 'worker-reaction')) !== ''
        || (await num(page, 'player-y')) > 0 || (await num(page, 'player-stop')) > 0 || (await num(page, 'worker-stop')) > 0
        || (await num(page, 'player-dodge')) > 0;
      if (busy) {
        await releaseHeld(page, keys);
        await page.clock.runFor(16);
        continue;
      }
      const towardKey = wx > px ? 'KeyD' : 'KeyA';
      const awayKey = wx > px ? 'KeyA' : 'KeyD';
      if (g < 300) {
        await releaseHeld(page, keys);
        if (step - lastDodge >= 40) {
          lastDodge = step; dodges++;
          await page.keyboard.down(awayKey);
          await page.clock.runFor(16);
          await page.keyboard.down('KeyU');
          await page.clock.runFor(16);
          await page.keyboard.up('KeyU');
          await page.clock.runFor(24);
          await page.keyboard.up(awayKey);
        } else {
          await setHeld(page, keys, [awayKey]);
          await page.clock.runFor(16);
        }
      } else if (g > 370) {
        await setHeld(page, keys, [towardKey]);
        await page.clock.runFor(16);
      } else if (step - lastWhiff >= 4) {
        await releaseHeld(page, keys);
        lastWhiff = step; whiffs++;
        await page.keyboard.down('KeyK');
        await page.clock.runFor(16);
        await page.keyboard.up('KeyK');
      } else {
        await releaseHeld(page, keys);
        await page.clock.runFor(16);
      }
    }
  } finally {
    await releaseHeld(page, keys);
  }
  return { started: (await attr(page, 'worker-action')) === KEY, startGap: await gap(page), whiffs, dodges };
}

test('public Versus CPU and active Free Practice CPU run named angelika Starlight Entrance at the game camera (#1184)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus CPU and Free Practice CPU on desktop');
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  // 1. Public Versus Against CPU on Street: named CPU Angelika in the P2 CPU seat starts Starlight.
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street' });
  await pinRoundSeed(page, 4);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  clockPaused.add(page);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'angelika');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
  const versusHp = await hpNow(page, 'player');
  const versus = await driveCpuStarlight(page);
  expect(versus.started, 'public Versus CPU P2 Angelika starts Starlight Entrance').toBe(true);
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'windup'
    && (await num(page, 'worker-action-time')) >= 0.05 && (await num(page, 'worker-action-time')) < 0.14,
  'versus-cpu-starlight-cue-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'active'
    && (await attr(page, 'player-blind')) !== '',
  'versus-cpu-starlight-flash-blind-1366x768-ru.png');
  expect(Number(await attr(page, 'player-blind')), 'Versus CPU flash blinds the open human Boxer').toBeGreaterThan(0.7);
  expect(await hpNow(page, 'player'), 'Versus CPU flash deals zero direct damage').toBe(versusHp);
  await actionClears(page, 'worker');

  // 2. Active Free Practice CPU dummy Angelika on practice.html (cpu mode, not passive).
  await page.goto(`${origin}/practice.html`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-26T11:00:00Z'));
  if ((await attr(page, 'practice-mode')) !== 'free') {
    await page.keyboard.press('Escape');
    await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
    for (let i = 0; i < 120 && (await attr(page, 'practice-mode')) !== 'free'; i++) await page.clock.runFor(20);
    await page.clock.runFor(50);
  }
  if (await page.locator('#practice-free-setup').isHidden()) {
    await page.keyboard.press('Escape');
    await expect(page.locator('#practice-free-setup')).toBeVisible();
  }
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
  const free = await driveFreeCpuStarlight(page);
  expect(free.started, `active Free Practice CPU Angelika starts Starlight after ${free.whiffs} whiffed openings`).toBe(true);
  expect(free.startGap, 'Free Practice CPU start sits in the outer Starlight band').toBeGreaterThan(282);
  expect(free.startGap).toBeLessThanOrEqual(389);
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'worker-cel')) === 'windup'
    && (await num(page, 'worker-action-time')) >= 0.05 && (await num(page, 'worker-action-time')) < 0.14,
  'free-practice-cpu-starlight-cue-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === KEY && (await attr(page, 'player-blind')) !== '',
    'free-practice-cpu-starlight-flash-blind-1366x768-ru.png');
  expect(Number(await attr(page, 'player-blind')), 'Free Practice CPU flash blinds the open human Boxer').toBeGreaterThan(0.5);
  await actionClears(page, 'worker');
  expect(errors).toEqual([]);
});

test('the Starlight flash and blind orbit stay framed across required viewports, orientation change and 200% zoom (#1184)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport sweep on desktop');
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const viewports: ReadonlyArray<readonly [number, number]> = [
    [320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080],
  ];
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await positionAtGap(page, 280, 'p1');
    await waitFightersIdle(page);
    await starlightChord(page, 'p1');
    await actionBecomes(page, 'player', KEY);
    await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'worker-blind')) !== '',
      `starlight-blind-${width}x${height}-ru.png`);
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena box`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    expect(box!.x, `${width}x${height}: arena left edge is inside the viewport`).toBeGreaterThanOrEqual(-2);
    expect(box!.x + box!.width, `${width}x${height}: arena right edge is inside the viewport`).toBeLessThanOrEqual(width + 2);
    await actionClears(page, 'player');
    for (let i = 0; i < 320 && (await attr(page, 'worker-blind')) !== ''; i++) await page.clock.runFor(16);
    await waitFightersIdle(page);
    await waitReuseReady(page);
  }
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await positionAtGap(page, 280, 'p1');
  await waitFightersIdle(page);
  await starlightChord(page, 'p1');
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'worker-blind')) !== '',
    'starlight-blind-683x384-200pct-zoom-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('mobile touch panel performs Back → Forward + Rear Kick with real multi-touch fingers at the game camera (#1184)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 30_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');

  const control = (inputName: string) => page.locator(`.touch-controls [data-input="${inputName}"]`);
  await expect(control('rearKick')).toBeVisible();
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
  for (let i = 0; i < 110; i++) {
    const g = await gap(page);
    if (Math.abs(g - 280) <= 14) break;
    const meX = await num(page, 'player-x'), otherX = await num(page, 'worker-x');
    const c = await center(otherX > meX ? 'right' : 'left', 100 + i);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c] });
    await page.clock.runFor(36);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(40);
  }
  await page.clock.runFor(200);
  await waitFightersIdle(page);
  const hp0 = await hpNow(page, 'worker');
  const facing = Number(await attr(page, 'player-facing'));
  const backName = facing === 1 ? 'left' : 'right';
  const forwardName = facing === 1 ? 'right' : 'left';
  const backPoint = await center(backName, 401);
  const forwardPoint = await center(forwardName, 402);
  const kickPoint = await center('rearKick', 403);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [backPoint] });
  await page.clock.runFor(44);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forwardPoint] });
  await page.clock.runFor(44);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(32);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [kickPoint] });
  await page.clock.runFor(32);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await actionBecomes(page, 'player', KEY);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'worker-blind')) !== '',
    'touch-starlight-blind-360x800-ru.png');
  expect(await hpNow(page, 'worker'), 'touch Back → Forward + Rear Kick applies the blind with zero damage').toBe(hp0);
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});
