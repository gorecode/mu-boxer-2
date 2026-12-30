import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { combatData } from '../src/fight/combat-data.ts';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Ground Wave («Взрывная волна», #1126) on real browser hosts at game camera:
 * real keyboard, emulated-pad and CDP touch Back → Forward + Heavy in both facings
 * with the approved cels and `fx/wave.png` layer sprite; one clean -14 low contact;
 * low block answer vs standing guard failure; airborne crossing miss; startup
 * interruption preventing emission; denied/illegal input; recovery and ordinary
 * Heavy independence; named `bandit` CPU standoff wave on DEV and real Story finale
 * at `mfc-manager-office` preserving win → epilogue; viewer hit/block/whiff in both
 * facings; training moment save/load and vitals-reset cleanup; responsive viewports.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1126');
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

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string, scene?: string): Promise<void> {
  await settings(page);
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
  if (scene) await page.locator(`#arena-option-${scene}`).click();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 150; i++) {
    if (await attr(page, 'phase') === 'fighting') break;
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
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(60);
      const settled = await gap(page);
      if (Math.abs(settled - target) <= tolerance + 8) {
        await page.clock.runFor(360); // neutral window beyond special/direction windows clears tap history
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

/** Real keyboard relative Back → Forward + Heavy on the chosen human seat, relative to its current facing. */
async function keyboardWave(page: Page, seat: 'p1' | 'p2' = 'p1', forwardHeld = false): Promise<void> {
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await arena(page).getAttribute(`data-${meSeat}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing)
    : (Number(await attr(page, `${otherSeat}-x`)) >= Number(await attr(page, `${meSeat}-x`)) ? 1 : -1);
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const heavyKey = seat === 'p1' ? 'KeyK' : 'Digit2';
  await page.keyboard.down(backKey);
  await page.clock.runFor(36);
  await page.keyboard.up(backKey);
  await page.clock.runFor(36);
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(36);
  if (!forwardHeld) await page.keyboard.up(fwdKey);
  await page.clock.runFor(28);
  await page.keyboard.down(heavyKey);
  await page.clock.runFor(28);
  await page.keyboard.up(heavyKey);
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
  for (let i = 0; i < 260 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

/** Waits until a live unresolved wave matches `predicate` and takes a full-viewport game-camera screenshot. */
async function waveShot(page: Page, name: string, predicate?: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const waves = await attr(page, 'bandit-waves');
    const resolved = await attr(page, 'bandit-wave-resolved');
    if (waves !== '0' && resolved === 'false' && (!predicate || await predicate())) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(8);
  }
  throw new Error(`live wave never satisfied shot condition for ${name} (waves=${await attr(page, 'bandit-waves')}, x=${await attr(page, 'bandit-wave-x')})`);
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, pose: string, name: string): Promise<void> {
  for (let i = 0; i < 140; i++) {
    const celAttr = await arena(page).getAttribute(`data-${seat}-cel`);
    const phaseOk = celAttr === null ? (await attr(page, `${seat}-action`)) === 'banditGroundWave' : celAttr === phase;
    if (phaseOk && (await attr(page, `${seat}-pose`)) === pose) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), name) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`cel ${phase}/${pose} never showed for ${name}`);
}

test.beforeAll(() => {
});

for (const seat of ['p1', 'p2'] as const) {
  const scene = seat === 'p1' ? 'underpass' : 'courtyard';
  test(`Ground Wave crest tracks the low hit edge and fades on ${scene} (${seat})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'two keyboard seats');
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await openVersusTwoHuman(page, seat === 'p1' ? 'bandit' : 'boxer', seat === 'p2' ? 'bandit' : 'boxer', scene);
    await keyboardWave(page, seat);
    const shot = (phase: string) => `wave-crest-${scene}-${phase}-1366x768-ru.png`;
    const crest = () => arena(page).evaluate((element, { world, wave }) => {
      const canvas = element as HTMLCanvasElement, d = canvas.dataset;
      const scale = Number(d.cameraScale) * canvas.width / world.width;
      const front = Number(d.banditWaveX) + wave.hitFar * Number(d.banditWaveFacing);
      const left = front - (Number(d.banditWaveFacing) > 0 ? 56 : 0);
      const pixels = canvas.getContext('2d')!.getImageData(
        (left - Number(d.cameraLeft)) * scale, (world.ground - wave.hitTop - Number(d.cameraTop)) * scale,
        56 * scale, wave.hitTop * scale,
      ).data;
      let light = 0, dark = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        // The camera vignette darkens the tip near the edge of the screen.
        if (pixels[i]! > 210 && pixels[i + 1]! > 190 && pixels[i + 2]! > 140) light++;
        if (pixels[i]! < 50 && pixels[i + 1]! < 35 && pixels[i + 2]! < 45) dark++;
      }
      return { light, dark };
    }, { world: combatData.arena, wave: combatData.projectile.banditWave });

    for (const phase of ['release', 'travel'] as const) {
      await waveShot(page, shot(phase), async () => phase === 'release'
        || Math.abs(Number(await attr(page, 'bandit-wave-x')) - Number(await attr(page, 'bandit-wave-origin'))) >= 150);
      expect(Number(await attr(page, 'bandit-wave-facing'))).toBe(seat === 'p1' ? 1 : -1);
      const { light, dark } = await crest();
      expect(light, phase).toBeGreaterThan(20);
      expect(dark, phase).toBeGreaterThan(20);
    }
    for (let i = 0; i < 50 && await attr(page, 'bandit-wave-resolved') !== 'true'; i++) await page.clock.runFor(12);
    expect(await attr(page, 'bandit-wave-outcome')).toBe('hit');
    await page.screenshot({ path: path.join(shots(), shot('contact')) });
    expect((await crest()).light).toBeGreaterThan(20);
    const age = Number(await attr(page, 'bandit-wave-age'));
    for (let i = 0; i < 40 && Number(await attr(page, 'bandit-wave-age')) < age + .08; i++) await page.clock.runFor(12);
    await page.screenshot({ path: path.join(shots(), shot('fade')) });
    expect(await attr(page, 'bandit-waves')).toBe('1');
    expect((await crest()).light).toBeLessThan(10);
    await page.clock.runFor(1100);
    expect(await attr(page, 'bandit-waves')).toBe('0');
  });
}

test('non-training stand at game camera: real keyboard chord starts Ground Wave with selected cels, travelling wave, single contact and recovery (#1126)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera evidence on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await positionAtGap(page, 520, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');

  await keyboardWave(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditGroundWave');
  await celShot(page, 'player', 'windup', '1', 'wave-load-p1-game-camera-1366x768-ru.png');
  await celShot(page, 'player', 'active', '2', 'wave-knuckle-release-p1-game-camera-1366x768-ru.png');
  await waveShot(page, 'wave-travel-p1-game-camera-1366x768-ru.png', async () => {
    const x = Number(await attr(page, 'bandit-wave-x')), originX = Number(await attr(page, 'bandit-wave-origin'));
    return x > originX + 40 && x < Number(await attr(page, 'worker-x')) - 40;
  });

  // Fixed origin and committed direction while wave lives.
  const origin1 = Number(await attr(page, 'bandit-wave-origin'));
  if (origin1 > 0) {
    for (let i = 0; i < 6; i++) {
      await page.clock.runFor(12);
      if ((await attr(page, 'bandit-wave-origin')) !== '') expect(Number(await attr(page, 'bandit-wave-origin'))).toBeCloseTo(origin1, 1);
      expect(Number(await attr(page, 'bandit-wave-facing'))).toBe(1);
    }
  }
  await actionClears(page, 'player');
  await page.clock.runFor(1600);
  expect(await attr(page, 'bandit-waves'), 'wave completed its full lifecycle and despawned').toBe('0');
  await page.screenshot({ path: path.join(shots(), 'wave-aftermath-p1-game-camera-1366x768-ru.png') });

  // Ordinary neutral Heavy still owns its own route after wave recovery and neutral window.
  await page.clock.runFor(360);
  const beforeHeavy = await attr(page, 'player-action');
  expect(beforeHeavy).toBe('');
  await page.keyboard.down('KeyK'); await page.clock.runFor(28); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'banditHeavyDrop');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('named CPU Bandit on non-training stand starts Ground Wave on sustained mid/far standoff (#1126)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'named CPU browser witness on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'boxer', p2: 'bandit' });
  await arena(page).focus();

  // Passive neutral player from round start lets the named policy hold its mid/far standoff band and release the wave.
  let sawStart = false;
  for (let i = 0; i < 1200 && !sawStart; i++) {
    await page.clock.runFor(16);
    if ((await attr(page, 'worker-action')) === 'banditGroundWave') sawStart = true;
  }
  expect(sawStart, 'named CPU Bandit started Ground Wave after standoff on real host').toBe(true);
  await celShot(page, 'worker', 'windup', '1', 'wave-cpu-load-game-camera-1366x768-ru.png');
  await waveShot(page, 'wave-cpu-wave-game-camera-1366x768-ru.png');
  await page.clock.runFor(2200);
  expect(errors).toEqual([]);
});

test('emulated pad relative Back → Forward + Heavy starts Ground Wave at game camera (#1126)', async ({ page }, info) => {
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
  await positionAtGap(page, 520, 'p1');

  // Pad D-pad Left (14) relative Back then D-pad Right (15) relative Forward + Heavy (button 2) for facing right.
  await padButton(14, true); await page.clock.runFor(40); await padButton(14, false); await page.clock.runFor(40);
  await padButton(15, true); await page.clock.runFor(40); await padButton(15, false); await page.clock.runFor(28);
  await padButton(2, true); await page.clock.runFor(30); await padButton(2, false);
  await actionBecomes(page, 'player', 'banditGroundWave');
  await waveShot(page, 'wave-pad-wave-game-camera-1366x768-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(1600);
  expect(await attr(page, 'bandit-waves')).toBe('0');
  expect(errors).toEqual([]);
});

test('public Versus two-human at game camera: clean hit, low-block answer vs standing-guard failure, airborne crossing, P2 facing-left chord (#1126)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'two-human Versus contracts on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'bandit', 'boxer');

  // 1) Clean contact: unguarded P2 takes one -14 low contact.
  await positionAtGap(page, 520, 'p1');
  const hpClean0 = await hpNow(page, 'worker');
  await keyboardWave(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditGroundWave');
  await waveShot(page, 'wave-versus-p1-travel-game-camera-1366x768-ru.png');
  await page.clock.runFor(1600);
  expect(hpClean0 - await hpNow(page, 'worker'), 'one clean wave deals 14 damage and never double-hits').toBe(14);

  // 2) Low block answer: P2 crouching guard (ArrowDown + Digit5) blocks wave for 0 HP while standing guard fails.
  await positionAtGap(page, 520, 'p1');
  await page.clock.runFor(360);
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('Digit5');
  for (let i = 0; i < 40; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-blocking')).toBe('true');
  const hpLow0 = await hpNow(page, 'worker');
  await keyboardWave(page, 'p1', true);
  await waveShot(page, 'wave-versus-low-block-game-camera-1366x768-ru.png', async () => {
    const wx = Number(await attr(page, 'bandit-wave-x')), px = Number(await attr(page, 'worker-x'));
    return Math.abs(wx - px) < 260; // wave about to meet low guard
  });
  await page.clock.runFor(2000);
  await page.keyboard.up('Digit5');
  await page.keyboard.up('ArrowDown');
  await page.clock.runFor(300);
  expect(await hpNow(page, 'worker'), 'crouching low guard blocks low wave for zero HP damage').toBe(hpLow0);
  expect(await attr(page, 'bandit-waves')).toBe('0');

  // Standing guard (Digit5 without Down) does NOT block the low wave.
  await page.clock.runFor(360);
  await page.keyboard.down('Digit5');
  for (let i = 0; i < 40; i++) await page.clock.runFor(16);
  expect(await attr(page, 'worker-blocking')).toBe('true');
  const hpStand0 = await hpNow(page, 'worker');
  await keyboardWave(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditGroundWave');
  await actionClears(page, 'player');
  await page.clock.runFor(1200);
  await page.keyboard.up('Digit5');
  expect(hpStand0 - await hpNow(page, 'worker'), 'standing guard fails against low wave').toBe(14);

  // 3) Airborne crossing answer: P2 jumps over the incoming wave and takes zero damage.
  await page.clock.runFor(360);
  await positionAtGap(page, 560, 'p1');
  const hpAir0 = await hpNow(page, 'worker');
  await keyboardWave(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditGroundWave');
  // Wait for wave emission (knuckles on floor), then jump immediately so P2 rises over the approaching wave.
  for (let i = 0; i < 120 && (await attr(page, 'bandit-waves')) === '0'; i++) await page.clock.runFor(8);
  expect(await attr(page, 'bandit-waves')).not.toBe('0');
  await page.keyboard.down('Digit6');
  await page.clock.runFor(50);
  await page.keyboard.up('Digit6');
  let sawAirborne = false, shotTaken = false;
  for (let i = 0; i < 80; i++) {
    if (Number(await attr(page, 'worker-y')) > 0) sawAirborne = true;
    const wx = Number(await attr(page, 'bandit-wave-x')), px = Number(await attr(page, 'worker-x'));
    if (!shotTaken && Number(await attr(page, 'worker-y')) > 0 && (await attr(page, 'bandit-waves')) !== '0' && Math.abs(wx - px) < 220) {
      await page.screenshot({ path: path.join(shots(), 'wave-versus-airborne-crossing-game-camera-1366x768-ru.png') });
      shotTaken = true;
    }
    await page.clock.runFor(8);
  }
  expect(sawAirborne, 'P2 genuinely jumped into the air').toBe(true);
  if (!shotTaken) await page.screenshot({ path: path.join(shots(), 'wave-versus-airborne-crossing-game-camera-1366x768-ru.png') });
  await page.clock.runFor(1800);
  expect(await hpNow(page, 'worker'), 'airborne crossing over wave takes zero damage').toBe(hpAir0);

  expect(errors).toEqual([]);
});

test('public Versus with P2 Bandit: facing-left human chord on P2 keys, startup interruption prevents emission and denied input (#1126)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'P2 Bandit and denial routes on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');

  // P2 Bandit faces left: relative Back is ArrowRight, relative Forward is ArrowLeft, Heavy is Digit2.
  await positionAtGap(page, 520, 'p2');
  const hpP1_0 = await hpNow(page, 'player');
  await keyboardWave(page, 'p2', false);
  await actionBecomes(page, 'worker', 'banditGroundWave');
  await celShot(page, 'worker', 'active', '2', 'wave-versus-p2-facing-left-slam-game-camera-1366x768-ru.png');
  await page.clock.runFor(60);
  await waveShot(page, 'wave-versus-p2-facing-left-wave-game-camera-1366x768-ru.png');
  await actionClears(page, 'worker');
  await page.clock.runFor(1600);
  expect(hpP1_0 - await hpNow(page, 'player'), 'P2 facing-left wave hits P1 cleanly for 14 and travels left').toBe(14);

  // Startup interruption: P2 Bandit starts cast close to P1; P1 Boxer jabs before knuckle release -> zero waves emitted.
  await page.clock.runFor(360);
  await positionAtGap(page, 165, 'p2');
  await keyboardWave(page, 'p2', false);
  await actionBecomes(page, 'worker', 'banditGroundWave');
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ'); // P1 Boxer fast jab
  let everWaveDuringInterrupt = false, sawWorkerHit = false;
  const workerHpStart = await hpNow(page, 'worker');
  for (let i = 0; i < 200; i++) {
    if ((await attr(page, 'bandit-waves')) !== '0') everWaveDuringInterrupt = true;
    await page.clock.runFor(12);
  }
  if ((await hpNow(page, 'worker')) < workerHpStart) sawWorkerHit = true;
  expect(sawWorkerHit, 'P1 jab really hit P2 Bandit during startup').toBe(true);
  expect(everWaveDuringInterrupt, 'startup interruption prevented any wave emission').toBe(false);
  await page.screenshot({ path: path.join(shots(), 'wave-startup-interrupted-game-camera-1366x768-ru.png') });

  // Denied/illegal input: guard-held chord and Down-held chord never start Ground Wave and never emit a wave.
  await page.clock.runFor(500);
  for (const modKey of ['KeyL', 'KeyS']) {
    await page.keyboard.down(modKey);
    await page.clock.runFor(60);
    await page.keyboard.down('KeyK');
    await page.clock.runFor(30);
    await page.keyboard.up('KeyK');
    await page.keyboard.up(modKey);
    await page.clock.runFor(400);
    expect(await attr(page, 'player-action')).not.toBe('banditGroundWave');
    expect(await attr(page, 'bandit-waves')).toBe('0');
  }
  await page.screenshot({ path: path.join(shots(), 'wave-denied-input-game-camera-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Ground Wave and stage hit, block, whiff in both facings (#1126)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = guide.locator('.guide-item').filter({ hasText: 'Взрывная волна' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('K');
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
      await page.goto(`${origin}/animations.html?char=bandit&id=banditGroundWave&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `bandit:banditGroundWave:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      const fit = page.locator('#viewer-fit');
      if (await fit.isVisible()) await fit.click();
      await scrub(Math.round(0.12 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'banditGroundWave-1');
      await scrub(Math.round(0.30 * 120));
      await expect(frame).toHaveAttribute('data-sprite', 'banditGroundWave-2');
      // Mid-flight wave frame in whole-frame view so the approved floor layer and both fighters read together.
      await scrub(Math.round(0.33 * 120));
      await page.screenshot({ path: path.join(shots(), `wave-viewer-${outcome}-side-${side}-1366x768-ru.png`) });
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
  expect(scenes).toContain('banditGroundWave');
  expect(errors).toEqual([]);
});

test('English HUD names Ground Wave on its active game-camera cast (#1126)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on desktop');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' }, { locale: 'en' });
  await positionAtGap(page, 520, 'p1');
  await keyboardWave(page, 'p1');
  await actionBecomes(page, 'player', 'banditGroundWave');
  await expect(page.locator('#player-technique')).toContainText('GROUND WAVE');
  await waveShot(page, 'wave-contact-game-camera-1366x768-en.png');
  expect(errors).toEqual([]);
});

test('Ground Wave stays framed at game camera across required viewports and orientation changes (#1126)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'multi-viewport framing on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  for (const [w, h] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.clock.runFor(160);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    const box = await arena(page).boundingBox();
    expect(box, `arena box at ${w}x${h}`).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(w + 1);
    expect(box!.height).toBeLessThanOrEqual(h + 1);
    if ((w === 844 && h === 390) || (w === 320 && h === 568) || (w === 1920 && h === 1080)) {
      await page.screenshot({ path: path.join(shots(), `wave-viewport-${w}x${h}-ru.png`) });
    }
  }
  expect(errors).toEqual([]);
});

test('training moment save/load restores live wave position and vitals reset clears hazards in real browser UI (#1126)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'training panel browser route on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.locator('#lineup-p1').selectOption('bandit');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#training-dummy').selectOption('idle');
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-training', 'true');
  await arena(page).focus();
  await positionAtGap(page, 600, 'p1');

  const panel = page.locator('#training-panel');
  if (!(await panel.evaluate(el => (el as HTMLDetailsElement).open))) {
    await page.locator('#training-panel summary').click();
  }

  // Cast wave via keyboard and freeze moment mid-flight through real UI buttons.
  await keyboardWave(page, 'p1', false);
  await actionBecomes(page, 'player', 'banditGroundWave');
  for (let i = 0; i < 120 && (await attr(page, 'bandit-waves')) === '0'; i++) await page.clock.runFor(8);
  expect(await attr(page, 'bandit-waves')).not.toBe('0');
  await page.clock.runFor(80); // wave travels forward clear of origin
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const savedX = Number(await attr(page, 'bandit-wave-x')), savedOrigin = Number(await attr(page, 'bandit-wave-origin'));
  expect(savedX).not.toBe(0);
  await page.locator('#training-save').click();
  await expect(page.locator('#training-load')).toBeEnabled();

  await page.locator('#training-freeze').click(); // unfreeze and let wave move
  await page.clock.runFor(260);
  await page.locator('#training-load').click();
  await page.clock.runFor(40);
  const restoredX = Number(await attr(page, 'bandit-wave-x'));
  expect(Math.abs(restoredX - savedX), `restored wave x ${restoredX} matches saved ${savedX}`).toBeLessThan(0.2);
  expect(Number(await attr(page, 'bandit-wave-origin'))).toBeCloseTo(savedOrigin, 1);

  // Vitals/retry reset button clears any live hazard.
  await page.locator('#training-freeze').click(); // unfreeze
  await page.locator('#training-health').click();
  expect(await attr(page, 'bandit-waves'), 'vitals/retry reset button clears floor hazard').toBe('0');
  expect(errors).toEqual([]);
});

test('real Story finale host runs named CPU Ground Wave at mfc-manager-office and preserves win → epilogue (#1126)', async ({ page }, info) => {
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
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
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

  // Sustained mid/far standoff: hold neutral player stance (release all keys) and let named bandit policy commit.
  let sawStoryStart = false;
  for (let i = 0; i < 900 && !sawStoryStart; i++) {
    await page.clock.runFor(16);
    if ((await attr(page, 'worker-action')) === 'banditGroundWave') sawStoryStart = true;
  }
  expect(sawStoryStart, 'Story finale named Bandit policy started Ground Wave at mfc-manager-office').toBe(true);
  await waveShot(page, 'wave-story-cpu-wave-mfc-manager-office-game-camera-1366x768-ru.png');

  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'wave-story-win-1366x768-ru.png') });
  await page.locator('#fight-continue').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'epilogue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  await page.screenshot({ path: path.join(shots(), 'wave-story-epilogue-1366x768-ru.png') });
  expect(duration('epilogue')).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('touch panel on non-training stand runs Back → Forward + Heavy as real fingers at game camera (#1126)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('bandit');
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
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };

  const touchChord = async (idBase: number) => {
    const back = await center('left', idBase), forward = await center('right', idBase + 1), heavy = await center('heavy', idBase + 2);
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

  await page.clock.runFor(300);
  await touchChord(2);
  await actionBecomes(page, 'player', 'banditGroundWave');
  await waveShot(page, 'wave-touch-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  await page.clock.runFor(1200);
  await page.screenshot({ path: path.join(shots(), 'wave-touch-360x800-aftermath-ru.png') });

  // Rotate/resize the already-open touch screen to 390x844 and repeat the real touch chord.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(150);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.clock.runFor(300);
  await touchChord(20);
  await actionBecomes(page, 'player', 'banditGroundWave');
  await actionClears(page, 'player');
  await page.screenshot({ path: path.join(shots(), 'wave-touch-390x844-game-camera-ru.png') });
  expect(errors).toEqual([]);
});
