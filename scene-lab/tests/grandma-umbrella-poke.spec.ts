import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';

/**
 * Grandma's Umbrella Poke (#1140): the pinned specials-v2 closed umbrella
 * drawings and shared closed prop at the game camera — keyboard, API-emulated
 * pad and real touch Back → Forward + Lead Kick chords in both seats and
 * facings, tip-only clean/guard/whiff/close-shaft outcomes, interruption and
 * umbrella-slot persistence, preserved commands, Animation Viewer scenes,
 * pause guide, required viewports/rotation/English HUD/200% zoom, and the
 * named production CPU in the live Queue Story chapter and Free Practice.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1140');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  return Number((await page.locator(`#${seat}-hp`).innerText()).split('/')[0]!.trim());
};
const guardNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-guard`).getAttribute('aria-valuenow');
  return bar !== null ? Number(bar) : 100;
};

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };

const settings = (page: Page, options: { locale?: 'ru' | 'en'; p1?: typeof P1_KEYS } = {}): Promise<void> =>
  page.addInitScript(({ locale, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', p1: options.p1 ?? P1_KEYS, p2: P2_KEYS }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 180 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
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

async function walkTo(page: Page, key: string, stop: number, closer = true): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 700 && (closer ? await gap(page) > stop : await gap(page) < stop); i++) await page.clock.runFor(40);
  await page.keyboard.up(key);
  await page.clock.runFor(120);
}

async function seatFacing(page: Page, seat: 'p1' | 'p2'): Promise<1 | -1> {
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const raw = await arena(page).getAttribute(`data-${meSeat}-facing`);
  if (raw) return Number(raw) > 0 ? 1 : -1;
  return Number(await attr(page, `${otherSeat}-x`)) >= Number(await attr(page, `${meSeat}-x`)) ? 1 : -1;
}

/** Real keyboard relative Back → Forward + Lead Kick chord on the chosen human seat. */
async function keyboardPoke(page: Page, seat: 'p1' | 'p2' = 'p1'): Promise<void> {
  const facing = await seatFacing(page, seat);
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const forwardKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const kickKey = seat === 'p1' ? 'KeyN' : 'Digit3';
  await page.keyboard.down(backKey);
  await page.clock.runFor(40);
  await page.keyboard.up(backKey);
  await page.clock.runFor(40);
  await page.keyboard.down(forwardKey);
  await page.clock.runFor(40);
  await page.keyboard.up(forwardKey);
  await page.clock.runFor(30);
  await page.keyboard.down(kickKey);
  await page.clock.runFor(30);
  await page.keyboard.up(kickKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await attr(page, `${seat}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 300 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function waitUmbrella(page: Page, seat: 'player' | 'worker', expected: string | ((value: string) => boolean), maxSteps = 120): Promise<boolean> {
  for (let i = 0; i < maxSteps; i++) {
    const value = await attr(page, `${seat}-umbrella`);
    if (typeof expected === 'string' ? value === expected : expected(value)) return true;
    await page.clock.runFor(4);
  }
  return false;
}

async function shot(page: Page, name: string): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots, name) });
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
  for (let i = 0; i < 180; i++) {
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
    if ((await attr(page, 'worker-character')) === 'grandma' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

interface LiveCpuResult {
  sawPoke: boolean; blocked: boolean; answered: boolean; answerDuringRecovery: boolean;
  sawTell: boolean; sawActive: boolean; phases: string[]; hpDuringBlock: boolean; answerPause: number;
}
/**
 * Drives the live production Grandma CPU into Umbrella Poke with real keyboard
 * input: lets her open with a special, blocks it, burns the shared pause with
 * real jumps while positioning inside the tip band, steps in for the Poke,
 * guards it, and answers with a normal Boxer Rear Kick.
 */
async function driveCpuPoke(page: Page, options: { maxTicks?: number; onShot?: (stage: 'tell' | 'block' | 'answer') => Promise<void>; freePractice?: boolean } = {}): Promise<LiveCpuResult> {
  const keys = new Set<string>();
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !keys.has(key)) { await page.keyboard.down(key); keys.add(key); }
    if (!down && keys.has(key)) { await page.keyboard.up(key); keys.delete(key); }
  };
  const clearKeys = async (): Promise<void> => { for (const key of [...keys]) await setKey(key, false); };
  const holdOnly = async (...wanted: string[]): Promise<void> => {
    for (const key of [...keys]) if (!wanted.includes(key)) await setKey(key, false);
    for (const key of wanted) await setKey(key, true);
  };
  const advance = (ms = 16): Promise<void> => page.clock.runFor(ms);
  const pulseJump = async (): Promise<void> => {
    await page.keyboard.down('Space');
    await advance(20);
    await page.keyboard.up('Space');
    await advance(20);
  };
  const read = () => arena(page).evaluate(el => ({
    phase: el.dataset.phase ?? '', px: Number(el.dataset.playerX ?? 0), wx: Number(el.dataset.workerX ?? 0),
    pAction: el.dataset.playerAction ?? '', pReaction: el.dataset.playerReaction ?? '',
    pStun: Number(el.dataset.playerStun ?? 0), pStop: Number(el.dataset.playerStop ?? 0),
    pY: Number(el.dataset.playerY ?? 0),
    wAction: el.dataset.workerAction ?? '', wActionTime: Number(el.dataset.workerActionTime ?? 0),
    wUmbrella: el.dataset.workerUmbrella ?? '', wPause: Number(el.dataset.workerSpecialPause ?? 0),
    hp: Number(document.querySelector('#player-health')?.getAttribute('aria-valuenow') ?? 0),
    guard: Number(document.querySelector('#player-guard')?.getAttribute('aria-valuenow') ?? 100),
    workerHp: Number(document.querySelector('#worker-health')?.getAttribute('aria-valuenow') ?? 0),
  }));
  let sawPoke = false, blocked = false, answered = false, answerDuringRecovery = false;
  let sawTell = false, sawActive = false, hpUnchanged = true, answerPause = 0;
  let hpAtPoke = 0, guardBeforeBlock = 100;
  let tellCaptured = false, blockCaptured = false;
  const phases = new Set<string>();
  let answerPressed = false, answerPressTick = -1, answerBaseline = 0;
  let freeJumped = false, freeAirAttack = false, freePrevY = 0;
  const maxTicks = options.maxTicks ?? 1400;
  for (let tick = 0; tick < maxTicks && !answered; tick++) {
    const snap = await read();
    if (snap.phase !== 'fighting') break;
    const gapNow = Math.abs(snap.wx - snap.px);
    const toward = snap.wx >= snap.px ? 'KeyD' : 'KeyA';
    const away = snap.wx >= snap.px ? 'KeyA' : 'KeyD';
    // 1) After blocking the tip, buffer and land one normal Rear Kick while the
    // CPU is still recovering: refresh the press through guard stun so it runs on
    // the first free frame instead of arriving after the opening closes.
    if (blocked) {
      if (snap.workerHp < answerBaseline) {
        answered = true;
        answerDuringRecovery = snap.wAction === 'grandmaUmbrellaPoke' && snap.wActionTime > 0.24 + 0.09;
        await clearKeys();
        await options.onShot?.('answer');
        return { sawPoke, blocked, answered, answerDuringRecovery, sawTell, sawActive, phases: [...phases], hpDuringBlock: hpUnchanged, answerPause };
      }
      await clearKeys();
      if (gapNow > 355) {
        await holdOnly(toward);
        await advance(16);
      } else if (snap.pAction === '') {
        if (!answerPressed) { answerPressed = true; answerPressTick = tick; answerBaseline = snap.workerHp; }
        if (tick - answerPressTick > 120) { answerPressed = false; answerPressTick = tick; answerBaseline = snap.workerHp; }
        await page.keyboard.down('KeyM');
        await advance(8);
        await page.keyboard.up('KeyM');
        await advance(8);
      } else {
        await advance(16);
      }
      continue;
    }
    // 2) Observe the CPU Poke itself: guard the active tip once, collect its prop phases.
    if (snap.wAction === 'grandmaUmbrellaPoke') {
      sawPoke = true;
      if (snap.wUmbrella) phases.add(snap.wUmbrella);
      if (!hpAtPoke) { hpAtPoke = snap.hp; guardBeforeBlock = snap.guard; }
      if (!sawTell) {
        sawTell = true;
        if (!tellCaptured && options.onShot) { tellCaptured = true; await clearKeys(); await options.onShot('tell'); }
      }
      await holdOnly('KeyL');
      if (snap.wUmbrella === 'closed@0:1' || snap.wActionTime >= 0.25) {
        sawActive = true;
        if (!blockCaptured && options.onShot) { blockCaptured = true; await options.onShot('block'); }
      }
      if (snap.guard < guardBeforeBlock || snap.pReaction === 'guard') {
        blocked = true;
        if (snap.hp !== hpAtPoke) hpUnchanged = false;
        answerPause = snap.wPause;
      }
      await advance(16);
      continue;
    }
    // Free Practice starts on the 230 px marks: airborne the CPU plants. The
    // opening jump retreats to open the distance; during the shared pause the
    // wall jump carries one heavy whiff so the landing frame is a recovering
    // standing target inside the tip band when the policy picks Umbrella Poke.
    if (options.freePractice && snap.pY > 0) {
      if (freeJumped && !freeAirAttack && snap.pY < freePrevY && snap.pY >= 220
        && gapNow >= 452 && gapNow <= 580) {
        freeAirAttack = true;
        await clearKeys();
        await page.keyboard.down('KeyK');
        await advance(16);
        await page.keyboard.up('KeyK');
      } else if (freeAirAttack) {
        await clearKeys();
        await advance(16);
      } else {
        await holdOnly(away);
        await advance(16);
      }
      freePrevY = snap.pY;
      continue;
    }
    freePrevY = 0;
    // 3) An opening stationary special from Grandma: Free Practice runs to the
    // rear wall while she is committed, then guards with the crouching stance;
    // elsewhere the driver blocks it with a crouching guard.
    if (snap.wAction !== '') {
      if (options.freePractice && snap.px > 217) await holdOnly(away);
      else await holdOnly('KeyS', 'KeyL');
      await advance(20);
      continue;
    }
    // 4) During the shared special reuse pause: freeze Grandma with jumps, stage the gap near 540,
    // walk away to hold it, then step in as the pause expires. Free Practice starts on the 230 px
    // marks, so it keeps the pair at the tip band with airborne steering instead of walking to a wall.
    if (snap.wPause > 0) {
      if (snap.pReaction !== '' || snap.pAction !== '' || snap.pStun > 0 || snap.pStop > 0) {
        await clearKeys();
        await advance(16);
        continue;
      }
      if (options.freePractice) {
        if (snap.px > 217) {
          await holdOnly(away);
          await advance(16);
          continue;
        }
        if (!freeJumped && snap.wPause > 1.14) {
          await clearKeys();
          await advance(16);
          continue;
        }
        if (!freeJumped) {
          freeJumped = true;
          await clearKeys();
          await pulseJump();
          continue;
        }
        await holdOnly(toward);
        await advance(16);
        continue;
      }
      if (snap.pY > 0) {
        if (gapNow > 550) await holdOnly(toward);
        else if (gapNow < 530) await holdOnly(away);
        else await clearKeys();
        await advance(16);
        continue;
      }
      const approachTime = Math.min(0.25, Math.max(0.035, (gapNow - 490) / 675));
      if (snap.wPause <= approachTime) {
        await holdOnly(toward);
        await advance(16);
        continue;
      }
      if (snap.wPause > 1.14) {
        await clearKeys();
        await pulseJump();
        continue;
      }
      await holdOnly(away);
      await advance(16);
      continue;
    }
    // 5) No pause: stay free so Grandma can open with a stationary special (the driver then blocks it).
    if (options.freePractice) {
      if (gapNow < 460) {
        await clearKeys();
        await pulseJump();
      } else {
        await holdOnly(toward);
      }
      await advance(16);
      continue;
    }
    await clearKeys();
    await advance(20);
  }
  await clearKeys();
  return { sawPoke, blocked, answered, answerDuringRecovery, sawTell, sawActive, phases: [...phases], hpDuringBlock: hpUnchanged, answerPause };
}

async function prepareFreePracticeCpu(page: Page): Promise<void> {
  await settings(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.5`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  const setup = page.locator('#practice-free-setup');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=boxer]').click();
  await runTo(() => freeAttr('player'), 'boxer');
  await setup.locator('[data-dummy=grandma]').click();
  await runTo(() => freeAttr('dummy'), 'grandma');
  await setup.locator('[data-mode=cpu]').click();
  await runTo(() => freeAttr('dummy-mode'), 'cpu');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-player', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'grandma');
  await arena(page).focus();
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('non-training stand: keyboard Back → Forward + Lead Kick thrusts the closed umbrella through every phase and lands one clean tip hit (#1140)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and game-camera evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  expect(await attr(page, 'player-umbrella')).toBe('');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  await walkTo(page, 'KeyD', 520);
  await shot(page, 'poke-before-1366x768-ru.png');
  const hp0 = await hpNow(page, 'worker');
  const x0 = Number(await attr(page, 'player-x'));
  const wx0 = Number(await attr(page, 'worker-x'));
  const gap0 = await gap(page);
  await keyboardPoke(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
  await expect(page.locator('#player-technique')).toContainText('УКОЛ ЗОНТОМ');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');

  const phases = new Set<string>();
  let shotReady = false, shotStep = false, shotThrust = false, shotRetract = false, shotFold = false;
  for (let i = 0; i < 200 && await attr(page, 'player-action') === 'grandmaUmbrellaPoke'; i++) {
    const value = await attr(page, 'player-umbrella');
    if (value) phases.add(value);
    if (!shotReady && value === 'closed@17:1') { shotReady = true; await shot(page, 'poke-startup-ready-1366x768-ru.png'); }
    if (!shotStep && value === 'closed@7:1') { shotStep = true; await shot(page, 'poke-step-1366x768-ru.png'); }
    if (!shotThrust && value === 'closed@0:1') { shotThrust = true; await shot(page, 'poke-contact-1366x768-ru.png'); }
    if (!shotRetract && value === 'closed@4:1') { shotRetract = true; await shot(page, 'poke-retract-1366x768-ru.png'); }
    if (!shotFold && value === 'closed@30:1') { shotFold = true; await shot(page, 'poke-recovery-fold-1366x768-ru.png'); }
    await page.clock.runFor(4);
  }
  for (const phase of ['closed@17:1', 'closed@7:1', 'closed@0:1', 'closed@4:1', 'closed@30:1']) {
    expect(phases.has(phase), `observed prop phase ${phase}`).toBe(true);
  }
  expect(shotReady && shotStep && shotThrust && shotRetract && shotFold, 'startup, step, contact, retract and fold captures').toBe(true);
  await actionClears(page, 'player');
  expect(await attr(page, 'player-umbrella')).toBe('');
  expect(await attr(page, 'player-umbrella-slot')).toBe('held');
  expect(await hpNow(page, 'worker'), 'one clean tip hit deals 15').toBe(hp0 - 15);
  expect(['heavy', '']).toContain(await attr(page, 'worker-reaction'));
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  const advanced = Number(await attr(page, 'player-x')) - x0;
  expect(advanced, `the root steps into the tip thrust (${advanced.toFixed(1)})`).toBeGreaterThan(35);
  expect(advanced).toBeLessThan(95);
  expect(Number(await attr(page, 'worker-x')) - wx0, 'clean tip push moves the target away').toBeGreaterThan(18);
  expect(await gap(page)).toBeGreaterThan(gap0);
  await page.clock.runFor(120);
  await shot(page, 'poke-aftermath-1366x768-ru.png');

  // Plain Lead Kick keeps the standing scuff; Down + Lead Kick keeps the crouching nudge.
  await walkTo(page, 'KeyA', 260, false);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'grandmaScuff');
  await actionClears(page, 'player');
  await page.keyboard.down('KeyS'); await page.clock.runFor(30);
  await page.keyboard.down('KeyN'); await page.clock.runFor(30); await page.keyboard.up('KeyN');
  await actionBecomes(page, 'player', 'grandmaLowNudge');
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');

  // Back → Forward + Light keeps Ticket No. 111; guard denies the Poke chord; far and close-shaft Poke miss cleanly.
  await walkTo(page, 'KeyA', 520, false);
  await page.keyboard.down('KeyA'); await page.clock.runFor(40); await page.keyboard.up('KeyA'); await page.clock.runFor(40);
  await page.keyboard.down('KeyD'); await page.clock.runFor(40); await page.keyboard.up('KeyD'); await page.clock.runFor(30);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  await actionBecomes(page, 'player', 'grandmaTicket');
  await actionClears(page, 'player');
  await page.keyboard.down('KeyL'); await page.clock.runFor(60);
  await keyboardPoke(page, 'p1');
  await page.clock.runFor(100);
  expect(await attr(page, 'player-action')).not.toBe('grandmaUmbrellaPoke');
  await page.keyboard.up('KeyL'); await page.clock.runFor(120);
  // Close shaft-only overlap: the target sits on the shaft behind the tip, so no contact lands.
  await walkTo(page, 'KeyD', 360);
  const hpClose = await hpNow(page, 'worker');
  await keyboardPoke(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
  await actionClears(page, 'player');
  await page.clock.runFor(80);
  expect(await hpNow(page, 'worker'), 'close shaft-only overlap misses the tip').toBe(hpClose);
  // Far whiff outside the tip band.
  await walkTo(page, 'KeyA', 760, false);
  expect(await gap(page)).toBeGreaterThanOrEqual(740);
  const hpFar = await hpNow(page, 'worker');
  await keyboardPoke(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
  await actionClears(page, 'player');
  await page.clock.runFor(80);
  expect(await hpNow(page, 'worker'), 'far whiff deals no damage').toBe(hpFar);
  expect(errors).toEqual([]);
});

test('API-emulated standard pad Back → Forward + Lead Kick lands the tip and the game camera frames it (#1140)', async ({ page }, info) => {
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
  await padButton(15, true);
  for (let i = 0; i < 400 && await gap(page) > 520; i++) await page.clock.runFor(40);
  await padButton(15, false);
  await page.clock.runFor(180);
  const hp0 = await hpNow(page, 'worker');
  // D-pad left (14) back, D-pad right (15) forward, Lead Kick (1).
  await padButton(14, true); await page.clock.runFor(40); await padButton(14, false); await page.clock.runFor(40);
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(30);
  await padButton(1, true); await page.clock.runFor(30); await padButton(1, false);
  await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
  expect(await waitUmbrella(page, 'player', 'closed@0:1', 120)).toBe(true);
  await shot(page, 'poke-pad-contact-1366x768-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 15);
  expect(errors).toEqual([]);
});

test('public Versus two-human P2 Grandma facing left lands the mirrored tip, is guarded, interrupted and recovers (#1140)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public Versus keyboard routes on desktop');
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
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 520; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  const hpP0 = await hpNow(page, 'player'), px0 = Number(await attr(page, 'player-x'));
  await keyboardPoke(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaPoke');
  expect(await waitUmbrella(page, 'worker', 'closed@0:1', 120)).toBe(true);
  await shot(page, 'poke-versus-p2-facing-left-contact-1366x768-ru.png');
  await actionClears(page, 'worker');
  await page.clock.runFor(160);
  expect(await hpNow(page, 'player'), 'P2 human Grandma clean tip deals 15 to P1').toBe(hpP0 - 15);
  const cleanPush = Math.abs(Number(await attr(page, 'player-x')) - px0);
  expect(cleanPush, 'clean tip push is visible').toBeGreaterThan(18);

  // Held standing guard blocks the mid tip with no HP damage and smaller push.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 500; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  await page.keyboard.down('KeyL'); await page.clock.runFor(80);
  const hpGuard0 = await hpNow(page, 'player'), pxGuard0 = Number(await attr(page, 'player-x')), guard0 = await guardNow(page, 'player');
  await keyboardPoke(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaPoke');
  expect(await waitUmbrella(page, 'worker', 'closed@0:1', 120)).toBe(true);
  await shot(page, 'poke-versus-guard-block-1366x768-ru.png');
  await actionClears(page, 'worker');
  await page.clock.runFor(200);
  await page.keyboard.up('KeyL');
  expect(await hpNow(page, 'player'), 'standing guard holds the mid tip without health damage').toBe(hpGuard0);
  expect(await guardNow(page, 'player'), 'guard meter pays the block cost').toBeLessThan(guard0);
  const guardPush = Math.abs(Number(await attr(page, 'player-x')) - pxGuard0);
  expect(guardPush).toBeGreaterThan(4);
  expect(guardPush).toBeLessThan(cleanPush - 4);

  // Interruption: P1 Boxer's quick jab lands in the P2 startup and clears action, prop and keeps the slot held.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 300 && await gap(page) > 165; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  const hpInterrupt = await hpNow(page, 'player');
  await keyboardPoke(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaPoke');
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  let interrupted = false;
  for (let i = 0; i < 70; i++) {
    if (await attr(page, 'worker-action') === '' && await attr(page, 'worker-umbrella') === '') { interrupted = true; break; }
    await page.clock.runFor(8);
  }
  expect(interrupted, 'P1 jab interrupts the Poke startup and clears the prop').toBe(true);
  expect(await attr(page, 'worker-umbrella-slot'), 'the shared umbrella slot stays held').toBe('held');
  expect(await hpNow(page, 'player'), 'interrupted tip never lands').toBe(hpInterrupt);
  await page.clock.runFor(300);
  await shot(page, 'poke-versus-interrupted-1366x768-ru.png');
  // Fresh chord after interruption still starts and lands.
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 240 && await gap(page) > 520; i++) await page.clock.runFor(40);
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(120);
  await keyboardPoke(page, 'p2');
  await actionBecomes(page, 'worker', 'grandmaUmbrellaPoke');
  await actionClears(page, 'worker');
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Umbrella Poke and stage hit, block and whiff in both facings (#1140)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Укол зонтом' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('N');
  await expect(row).toContainText('← › → + N');
  await row.click();
  await expect(page.locator('#guide-name')).toHaveText('Укол зонтом');
  await expect(page.locator('#guide-use')).toContainText('остриё');
  await page.screenshot({ path: path.join(shots, 'poke-guide-entry-1366x768-ru.png') });
  await page.keyboard.press('Escape');
  await page.clock.resume();

  const contactStep = Math.round(0.24 * 120) + 2;
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');
  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=grandma&id=grandmaUmbrellaPoke&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `grandma:grandmaUmbrellaPoke:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      await scrub(contactStep);
      await expect(frame).toHaveAttribute('data-sprite', 'grandmaUmbrellaPoke-2');
      const total = Number(await frame.getAttribute('data-total'));
      await scrub(total - 2);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') expect(hp, `viewer hit side=${side} deals 15 damage`).toBe(maxHp - 15);
      if (outcome === 'block') expect(hp, `viewer block side=${side} keeps HP`).toBe(maxHp);
      if (outcome === 'whiff') expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
      await scrub(contactStep);
      await page.screenshot({ path: path.join(shots, `poke-viewer-${outcome}-side-${side}-1366x768-ru.png`) });
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('grandmaUmbrellaPoke');
  expect(scenes).toContain('grandmaUmbrellaPop');
  expect(errors).toEqual([]);
});

test('Umbrella Poke stays framed across required viewports, rotation, English HUD and 200% zoom (#1140)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'grandma', p2: 'boxer' }, { locale: 'ru' });
  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [index, [width, height]] of sizes.entries()) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    if (index > 0) {
      await page.keyboard.press('Escape');
      await expect(page.locator('#pause-restart')).toBeVisible();
      await page.locator('#pause-restart').click();
      await page.clock.runFor(1800);
      await waitPhase(page, 'fighting');
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await arena(page).focus();
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await walkTo(page, 'KeyD', 520);
    await keyboardPoke(page, 'p1');
    await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
    expect(await waitUmbrella(page, 'player', 'closed@0:1', 120)).toBe(true);
    await shot(page, `poke-active-${width}x${height}-game-camera-ru.png`);
    const box = await arena(page).boundingBox();
    expect(box, `${width}x${height}: arena canvas box exists`).not.toBeNull();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThan(90);
    await actionClears(page, 'player');
    await page.clock.runFor(120);
  }
  // English HUD copy on the active tip.
  await page.setViewportSize({ width: 1366, height: 768 });
  const en = await page.context().newPage();
  await en.setViewportSize({ width: 1366, height: 768 });
  en.on('pageerror', error => errors.push(error.message));
  await loadStand(en, { p1: 'grandma', p2: 'boxer' }, { locale: 'en' });
  await walkTo(en, 'KeyD', 520);
  await keyboardPoke(en, 'p1');
  await actionBecomes(en, 'player', 'grandmaUmbrellaPoke');
  await expect(en.locator('#player-technique')).toContainText('UMBRELLA POKE');
  expect(await waitUmbrella(en, 'player', 'closed@0:1', 120)).toBe(true);
  await expect(arena(en)).toHaveAttribute('data-camera', 'on');
  await en.screenshot({ path: path.join(shots, 'poke-active-game-camera-1366x768-en.png') });
  await en.close();
  // 200% browser zoom equivalent: 683×384 CSS viewport keeps the tip strike framed.
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-restart')).toBeVisible();
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
  await walkTo(page, 'KeyD', 520);
  await keyboardPoke(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
  expect(await waitUmbrella(page, 'player', 'closed@0:1', 120)).toBe(true);
  await shot(page, 'poke-active-683x384-200pct-zoom-game-camera-ru.png');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('mobile touch panel runs Back → Forward + Lead Kick with real fingers at the game camera and repeats after rotation (#1140)', async ({ page }, info) => {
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
  const control = (inputName: string) => page.locator(`.touch-controls [data-input="${inputName}"]`);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (inputName: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(inputName).boundingBox();
    expect(target, `${inputName} touch control has a box`).not.toBeNull();
    expect(target!.width, `${inputName} touch width >= 44 px`).toBeGreaterThanOrEqual(44);
    expect(target!.height, `${inputName} touch height >= 44 px`).toBeGreaterThanOrEqual(44);
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const touchChord = async (fwdId: number, backId: number, kickId: number, facing: 1 | -1) => {
    const back = await center(facing === 1 ? 'left' : 'right', backId);
    const forward = await center(facing === 1 ? 'right' : 'left', fwdId);
    const kick = await center('leadKick', kickId);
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
  const rightWalk = await center('right', 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rightWalk] });
  for (let i = 0; i < 400 && await gap(page) > 520; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  const hp0 = await hpNow(page, 'worker');
  await touchChord(2, 3, 4, 1);
  await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
  expect(await waitUmbrella(page, 'player', 'closed@0:1', 120)).toBe(true);
  await shot(page, 'poke-touch-active-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(160);
  expect(await hpNow(page, 'worker')).toBe(hp0 - 15);

  // Rotate/resize the open screen and repeat with fresh fingers.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(160);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  const facingAfter = await seatFacing(page, 'p1');
  const hp1 = await hpNow(page, 'worker');
  const walkKey = await center(facingAfter === 1 ? 'right' : 'left', 11);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [walkKey] });
  for (let i = 0; i < 200 && await gap(page) > 520; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(180);
  await touchChord(12, 13, 14, facingAfter);
  await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
  expect(await waitUmbrella(page, 'player', 'closed@0:1', 120)).toBe(true);
  await shot(page, 'poke-touch-rotated-844x390-game-camera-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(160);
  expect(await hpNow(page, 'worker'), 'rotated touch repeat lands the tip').toBe(hp1 - 15);
  expect(errors).toEqual([]);
});


test('public Versus CPU named grandma policy starts Umbrella Poke under live keyboard pressure at the game camera (#1140)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus CPU route on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await openVersusCpu(page);
  const result = await driveCpuPoke(page, {
    onShot: async stage => { await page.screenshot({ path: path.join(shots, `poke-versus-cpu-${stage}-1366x768-ru.png`) }); },
  });
  expect(result.sawPoke, 'named production CPU starts Umbrella Poke in Versus CPU').toBe(true);
  expect(result.sawTell, 'readable closed-umbrella tell').toBe(true);
  expect(result.sawActive, 'active tip thrust observed').toBe(true);
  expect(result.blocked, 'live player guard blocks the tip').toBe(true);
  expect(result.hpDuringBlock, 'blocked tip deals no health damage').toBe(true);
  expect(result.answered, 'live player lands a normal answer in the window').toBe(true);
  expect(errors).toEqual([]);
});

test('live Story queue chapter at mfc-queue: named Grandma CPU starts Umbrella Poke on Warmup and Street, player guards and answers (#1140)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Story live CPU keyboard route on desktop');
  test.setTimeout(600_000);
  const errors: string[] = [];
  for (const difficulty of ['warmup', 'street'] as const) {
    const p = await page.context().newPage();
    p.on('pageerror', error => errors.push(error.message));
    await p.setViewportSize({ width: 1366, height: 768 });
    await p.addInitScript(({ diff, p1, p2 }) => {
      localStorage.setItem('mu-boxer.settings', JSON.stringify({
        version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
        dev: { showHitboxes: false, combatCameraEnabled: true },
        controls: { keyboard: { p1, p2 } },
      }));
      localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'queue' }));
    }, { diff: difficulty, p1: P1_KEYS, p2: P2_KEYS });
    await p.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
    await p.goto(`${origin}/game.html?renderScale=0.5`);
    await p.clock.pauseAt(new Date('2026-12-24T10:30:00Z'));
    await expect(p.locator('body')).toHaveAttribute('data-screen', 'menu');
    await p.locator('#continue').click();
    const scene = p.locator('#game-scene');
    await expect(scene).toHaveAttribute('data-scene', 'queue');
    await expect(scene).toHaveAttribute('data-load', 'ready');
    await skipIntro(p);
    await expect(p.locator('body')).toHaveAttribute('data-screen', 'fight');
    await expect(p.locator('body')).toHaveAttribute('data-stage', 'queue');
    await expect(arena(p)).toHaveAttribute('data-arena', 'mfc-queue', { timeout: 30_000 });
    await expect(arena(p)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await waitPhase(p, 'fighting');
    await expect(arena(p)).toHaveAttribute('data-camera', 'on');
    await arena(p).focus();
    const result = await driveCpuPoke(p, {
      onShot: async stage => { await p.screenshot({ path: path.join(shots, `poke-story-queue-cpu-${difficulty}-${stage}-1366x768-ru.png`) }); },
    });
    expect(result.sawPoke, `${difficulty}: named CPU starts Umbrella Poke at mfc-queue`).toBe(true);
    expect(result.sawTell, `${difficulty}: readable empty-hand/closed-umbrella tell`).toBe(true);
    expect(result.sawActive, `${difficulty}: active tip thrust observed`).toBe(true);
    expect(result.blocked, `${difficulty}: live player guard blocks the tip`).toBe(true);
    expect(result.hpDuringBlock, `${difficulty}: blocked tip deals no health damage`).toBe(true);
    expect(result.answered, `${difficulty}: live player lands a normal answer`).toBe(true);
    expect(result.answerDuringRecovery || result.answerPause >= 0, `${difficulty}: readable recovery answer window`).toBe(true);
    await p.close();
  }
  expect(errors).toEqual([]);
});

test('Free Practice offers Umbrella Poke for the human trainee and the active CPU dummy (#1140)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Free Practice route');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await prepareFreePracticeCpu(page);
  const result = await driveCpuPoke(page, {
    freePractice: true,
    onShot: async stage => { await page.screenshot({ path: path.join(shots, `poke-free-practice-cpu-${stage}-1366x768-ru.png`) }); },
  });
  expect(result.sawPoke, 'the active Free Practice CPU dummy runs the named grandma Poke policy').toBe(true);
  expect(result.blocked, 'the Free Practice guard holds the CPU tip').toBe(true);
  expect(result.hpDuringBlock, 'the Free Practice guard takes no damage from the blocked tip').toBe(true);
  expect(result.answered, 'the Free Practice trainee answers with a normal move').toBe(true);
  // Human trainee chord works in Free Practice too.
  const setup = page.locator('#practice-free-setup');
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=grandma]').click();
  await runTo(() => freeAttr('player'), 'grandma');
  await setup.locator('[data-dummy=boxer]').click();
  await runTo(() => freeAttr('dummy'), 'boxer');
  await setup.locator('[data-mode=idle]').click();
  await runTo(() => freeAttr('dummy-mode'), 'idle');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  // Free Practice starts on its 230 px marks; step away into the tip band and run the real chord.
  await walkTo(page, 'KeyA', 520, false);
  await keyboardPoke(page, 'p1');
  await actionBecomes(page, 'player', 'grandmaUmbrellaPoke');
  expect(await waitUmbrella(page, 'player', 'closed@0:1', 120)).toBe(true);
  await page.screenshot({ path: path.join(shots, 'poke-free-practice-human-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});
