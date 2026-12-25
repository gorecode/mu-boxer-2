import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';
import { skipIntro } from './cutscene-input.ts';

/**
 * Public cutscene-proportion acceptance for Angelika (#1171): full-viewport
 * 1366x768 RU captures with the normal camera and HUD in Two Players and in
 * the Story dressing-room chapter, across standing, walk, guard, crouch,
 * representative attack and hurt poses in both facings with real keyboard
 * input, plus close standing contact, far miss and named CPU reach checks.
 * Set ANGELIKA_SHOT_SUBDIR=before on the uncalibrated base runtime to capture
 * the matched before set with the same flow.
 */
const origin = harness.previewBase;
const shotsRoot = path.resolve(process.cwd(), '../docs/verification/issue-1171');
const subDir = process.env.ANGELIKA_SHOT_SUBDIR || 'after';
const isAfter = subDir !== 'before';
const outDir = path.join(shotsRoot, subDir);
test.use({ video: 'off' });
test.beforeAll(() => { mkdirSync(outDir, { recursive: true }); });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const hp = async (page: Page, slot: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${slot}-hp`).textContent() ?? '').split('/')[0]!.trim());
const positions = async (page: Page) => ({
  playerX: Number(await attr(page, 'player-x')), workerX: Number(await attr(page, 'worker-x')),
  gap: Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x'))),
});

async function runUntil(page: Page, read: () => Promise<boolean>, budget = 500, step = 8): Promise<void> {
  for (let i = 0; i < budget && !(await read()); i++) await page.clock.runFor(step);
  expect(await read(), 'the expected fixed-step condition was reached').toBe(true);
}

async function tapKey(page: Page, key: string, hold = 16): Promise<void> {
  await page.keyboard.down(key);
  await page.clock.runFor(hold);
  await page.keyboard.up(key);
}

async function waitIdle(page: Page): Promise<void> {
  await runUntil(page, async () =>
    (await attr(page, 'player-action')) === '' && (await attr(page, 'worker-action')) === ''
    && (await attr(page, 'player-reaction')) === '' && (await attr(page, 'worker-reaction')) === ''
    && Number(await attr(page, 'player-stop')) < 0.01 && Number(await attr(page, 'worker-stop')) < 0.01, 400, 8);
}

async function openTwoPlayers(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1&lang=ru`);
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
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 120 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await expect(arena(page)).toHaveAttribute('data-player-character', p1Char);
  await expect(arena(page)).toHaveAttribute('data-worker-character', p2Char);
  await arena(page).focus();
}

async function openStoryService(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: false },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'service' }));
  });
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'service');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
  await runUntil(page, async () => (await attr(page, 'phase')) === 'fighting', 900, 8);
  await page.clock.runFor(32);
  await arena(page).focus();
}

async function approachGap(page: Page, target: number, key: string): Promise<number> {
  await page.keyboard.down(key);
  try {
    for (let i = 0; i < 900; i++) {
      if ((await positions(page)).gap <= target) break;
      await page.clock.runFor(4);
    }
  } finally {
    await page.keyboard.up(key);
  }
  await page.clock.runFor(60);
  return (await positions(page)).gap;
}

/** Measures drawn crown-to-floor pixel heights on the live fight canvas by subtracting a clean Skia background render at the same view transform. */
async function measureOnCanvas(page: Page): Promise<{ boxerHeight: number; angelikaHeight: number; ratio: number; detail: Record<string, number> }> {
  return await page.evaluate(async (bgUrl: string) => {
    const c = document.querySelector<HTMLCanvasElement>('#arena')!;
    const ctx = c.getContext('2d')!;
    const w = c.width, h = c.height;
    const actual = ctx.getImageData(0, 0, w, h).data;
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('arena bg load failed')); img.src = bgUrl; });
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const octx = off.getContext('2d')!;
    const raster = w / 1600;
    octx.setTransform(raster, 0, 0, raster, 0, 0);
    octx.drawImage(img, 0, 0, 1600, 900);
    const vs = Number(c.dataset.viewScale || c.dataset.cameraScale || '1');
    const vx = Number(c.dataset.viewX ?? 0), vy = Number(c.dataset.viewY ?? 0);
    octx.save();
    octx.translate(vx, vy); octx.scale(vs, vs);
    octx.drawImage(img, 0, 0, 1600, 900);
    octx.restore();
    const ref = octx.getImageData(0, 0, w, h).data;
    const floorCanvas = 820 * vs + vy;
    const measure = (wx: number) => {
      const cx = (wx * vs + vx) * raster;
      const x0 = Math.max(0, Math.round(cx - 85)), x1 = Math.min(w, Math.round(cx + 85));
      const yTopMin = Math.round(125 * raster);
      const rowHas = (y: number): number => {
        let count = 0;
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          const d = Math.max(Math.abs(actual[i]! - ref[i]!), Math.abs(actual[i + 1]! - ref[i + 1]!), Math.abs(actual[i + 2]! - ref[i + 2]!));
          if (d > 55) count++;
        }
        return count;
      };
      let top = yTopMin;
      for (let y = yTopMin; y < Math.round(floorCanvas - 60); y++) {
        if (rowHas(y) >= 8 && rowHas(y + 1) >= 8 && rowHas(y + 2) >= 8) { top = y; break; }
      }
      // Height above the shared fight floor line on the canvas (both fighters stand on the same floor).
      const bot = Math.round(floorCanvas);
      return { top, bot, h: bot - top, cx };
    };
    const px = Number(c.dataset.playerX), wx = Number(c.dataset.workerX);
    const playerIsBoxer = c.dataset.playerCharacter === 'boxer';
    const boxer = measure(px);
    const angelika = measure(wx);
    const b = playerIsBoxer ? boxer : angelika;
    const a = playerIsBoxer ? angelika : boxer;
    return { boxerHeight: b.h, angelikaHeight: a.h, ratio: a.h / b.h, detail: { boxerTop: b.top, boxerBot: b.bot, angelikaTop: a.top, angelikaBot: a.bot } };
  }, `${origin}/art/fight/arena.webp`);
}

async function saveShot(page: Page, name: string, tag: string, measurements: Record<string, unknown>[], measurePixels = false): Promise<void> {
  const file = `${name}-1366x768-ru.png`;
  await page.screenshot({ path: path.join(outDir, file) });
  const entry: Record<string, unknown> = {
    file, tag, shaWorktreeNote: subDir,
    viewport: page.viewportSize(),
    playerX: await attr(page, 'player-x'), workerX: await attr(page, 'worker-x'),
    playerFacing: await attr(page, 'player-facing'), workerFacing: await attr(page, 'worker-facing'),
    playerPose: await attr(page, 'player-pose'), workerPose: await attr(page, 'worker-pose'),
    playerWalkCel: await attr(page, 'player-walk-cel'), workerWalkCel: await attr(page, 'worker-walk-cel'),
    playerStateCel: await attr(page, 'player-state-cel'), workerStateCel: await attr(page, 'worker-state-cel'),
    playerAction: await attr(page, 'player-action'), workerAction: await attr(page, 'worker-action'),
    playerReaction: await attr(page, 'player-reaction'), workerReaction: await attr(page, 'worker-reaction'),
    playerBlocking: await attr(page, 'player-blocking'), workerBlocking: await attr(page, 'worker-blocking'),
    cameraScale: await attr(page, 'camera-scale'), cameraLeft: await attr(page, 'camera-left'), cameraTop: await attr(page, 'camera-top'),
    viewScale: await attr(page, 'view-scale'), viewX: await attr(page, 'view-x'), viewY: await attr(page, 'view-y'),
  };
  if (measurePixels) entry.onCanvas = await measureOnCanvas(page);
  measurements.push(entry);
}

test('public paired standing reference beside Boxer at 1366x768 with normal HUD', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'full viewport captures');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const measurements: Record<string, unknown>[] = [];

  await openTwoPlayers(page, 'boxer', 'angelika');
  await runUntil(page, async () => ((await page.locator('#timer').textContent()) ?? '').trim() === '88', 120, 16);
  expect(await hp(page, 'player')).toBe(200);
  expect(await hp(page, 'worker')).toBe(90);
  expect(await attr(page, 'player-facing')).toBe('1');
  expect(await attr(page, 'worker-facing')).toBe('-1');
  await saveShot(page, 'two-players-angelika-stance', 'two-players boxer-p1 angelika-p2 standing', measurements, true);
  if (isAfter) {
    const m = (measurements[0] as { onCanvas: { ratio: number } }).onCanvas;
    console.log(`[pixels] two-players boxer-vs-angelika ratio=${m.ratio.toFixed(4)} detail=${JSON.stringify(m)}`);
    expect(m.ratio, 'standing Angelika reads at 96-97% of Boxer on one fight floor').toBeGreaterThanOrEqual(0.955);
    expect(m.ratio).toBeLessThanOrEqual(0.972);
  }

  await openStoryService(page);
  await saveShot(page, 'story-service-angelika-stance', 'story service dressing-room opening step', measurements);
  await page.clock.runFor(1400);
  await saveShot(page, 'story-service-angelika-live', 'story service dressing-room live CPU engagement', measurements);

  expect(errors).toEqual([]);
  writeFileSync(path.join(outDir, 'measurements-stance.json'), JSON.stringify(measurements, null, 2) + '\n');
});

test('Angelika public poses, transitions and both facings with real input', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const measurements: Record<string, unknown>[] = [];

  for (const side of ['p1', 'p2'] as const) {
    const angelikaIsPlayer = side === 'p1';
    await openTwoPlayers(page, angelikaIsPlayer ? 'angelika' : 'boxer', angelikaIsPlayer ? 'boxer' : 'angelika');
    const tagSide = angelikaIsPlayer ? 'facing-right' : 'facing-left';
    await saveShot(page, `two-players-angelika-stance-${tagSide}`, `two-players angelika ${tagSide} standing`, measurements, true);

    const walkKey = angelikaIsPlayer ? 'KeyD' : 'ArrowLeft';
    const targetSeat = angelikaIsPlayer ? 'player' : 'worker';
    await page.keyboard.down(walkKey);
    await runUntil(page, async () => (await attr(page, `${targetSeat}-walk-cel`)) !== '', 200, 8);
    await runUntil(page, async () => (await attr(page, `${targetSeat}-walk-cel`)) !== '0', 100, 16);
    await saveShot(page, `two-players-angelika-walk-${tagSide}`, `two-players angelika ${tagSide} walk`, measurements);
    await page.keyboard.up(walkKey);
    await waitIdle(page);

    const blockKey = angelikaIsPlayer ? 'KeyL' : 'Digit5';
    await page.keyboard.down(blockKey);
    await runUntil(page, async () => (await attr(page, `${targetSeat}-blocking`)) === 'true', 100, 8);
    await saveShot(page, `two-players-angelika-guard-${tagSide}`, `two-players angelika ${tagSide} high guard`, measurements);
    await page.keyboard.up(blockKey);
    await waitIdle(page);

    const downKey = angelikaIsPlayer ? 'KeyS' : 'ArrowDown';
    await page.keyboard.down(downKey);
    await runUntil(page, async () => (await attr(page, `${targetSeat}-state-cel`)) === '6' || (await attr(page, `${targetSeat}-pose`)) === '6', 100, 8);
    await page.clock.runFor(80);
    await saveShot(page, `two-players-angelika-crouch-${tagSide}`, `two-players angelika ${tagSide} crouch`, measurements);
    await page.keyboard.up(downKey);
    await waitIdle(page);

    await approachGap(page, 300, angelikaIsPlayer ? 'KeyD' : 'ArrowLeft');
    const kickKey = angelikaIsPlayer ? 'KeyM' : 'Digit4';
    await tapKey(page, kickKey);
    await runUntil(page, async () => (await attr(page, `${targetSeat}-action`)) === 'angelikaRehearsalKick'
      && ['active', 'settle'].includes(await attr(page, `${targetSeat}-cel`)), 120, 4);
    await saveShot(page, `two-players-angelika-attack-${tagSide}`, `two-players angelika ${tagSide} rehearsal kick active`, measurements);
    await waitIdle(page);

    // Close standing hit: Boxer walks to close standing range and lands a real standing Light on Angelika (90 -> 81).
    const boxerWalkKey = angelikaIsPlayer ? 'ArrowLeft' : 'KeyD';
    const boxerJabKey = angelikaIsPlayer ? 'Digit1' : 'KeyJ';
    await approachGap(page, 190, boxerWalkKey);
    await tapKey(page, boxerJabKey);
    await runUntil(page, async () => (await attr(page, `${targetSeat}-reaction`)) !== '', 120, 4);
    expect(await attr(page, `${targetSeat}-reaction`)).toBe('light');
    await saveShot(page, `two-players-angelika-hurt-${tagSide}`, `two-players angelika ${tagSide} hurt from Boxer standing light`, measurements);
    expect(await hp(page, targetSeat), 'close standing Light takes 9 HP from calibrated Angelika').toBe(90 - 9);
    await waitIdle(page);

    // Ordinary miss beyond range: retreat away from Angelika past both reach bands with real held input and confirm J misses with no reaction.
    const boxerRetreatKey = angelikaIsPlayer ? 'ArrowRight' : 'KeyA';
    await page.keyboard.down(boxerRetreatKey);
    for (let i = 0; i < 900 && (await positions(page)).gap < 430; i++) await page.clock.runFor(8);
    await page.keyboard.up(boxerRetreatKey);
    await page.clock.runFor(300);
    expect((await positions(page)).gap).toBeGreaterThan(420);
    const hpBeforeFar = await hp(page, targetSeat);
    await tapKey(page, boxerJabKey);
    await runUntil(page, async () => ['active', 'settle'].includes(await attr(page, angelikaIsPlayer ? 'worker-cel' : 'player-cel')), 120, 4);
    await page.clock.runFor(120);
    expect(await hp(page, targetSeat), 'far standing Light misses beyond range').toBe(hpBeforeFar);
    expect(await attr(page, `${targetSeat}-reaction`)).toBe('');
    await saveShot(page, `two-players-angelika-far-miss-${tagSide}`, `two-players angelika ${tagSide} far miss beyond range`, measurements);
    await waitIdle(page);
  }

  expect(errors).toEqual([]);
  writeFileSync(path.join(outDir, 'measurements-poses.json'), JSON.stringify(measurements, null, 2) + '\n');
});

test('Story dressing-room standing, guard, CPU legal reach and Angelika hurt with real input', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Story desktop route');
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const measurements: Record<string, unknown>[] = [];

  await openStoryService(page);
  // Standing idle between her CPU decisions.
  await runUntil(page, async () => {
    const pose = await attr(page, 'worker-pose');
    return (pose === '0' || pose === '1') && (await attr(page, 'worker-walk-cel')) === '' && (await attr(page, 'worker-action')) === '';
  }, 1500, 8);
  await saveShot(page, 'story-service-angelika-standing-idle', 'story service standing idle on dressing-room floor', measurements);

  // Walk pose in Story.
  await runUntil(page, async () => (await attr(page, 'worker-walk-cel')) !== '', 1500, 8);
  await saveShot(page, 'story-service-angelika-walk-live', 'story service live walk', measurements);

  // Named Angelika CPU reaches and lands one touched attack legally on Boxer while Boxer stands in the room.
  const hpBeforeCpu = await hp(page, 'player');
  let cpuKindAtContact = '', cpuGapAtContact = 0;
  for (let i = 0; i < 2400 && (await hp(page, 'player')) === hpBeforeCpu; i++) {
    await page.clock.runFor(8);
    const kind = await attr(page, 'worker-action');
    if (kind.startsWith('angelika') && ['active', 'settle'].includes(await attr(page, 'worker-cel'))) {
      cpuKindAtContact = kind;
      cpuGapAtContact = (await positions(page)).gap;
    }
  }
  const hpAfterCpu = await hp(page, 'player');
  expect(hpAfterCpu, 'named Story Angelika CPU lands an attack on Boxer').toBeLessThan(hpBeforeCpu);
  expect(cpuKindAtContact, 'the landing CPU attack is one of her named-kit attacks').toMatch(/^angelika/);
  console.log(`[cpu] Story named Angelika CPU landed ${cpuKindAtContact} at gap=${cpuGapAtContact.toFixed(1)} Boxer HP ${hpBeforeCpu} -> ${hpAfterCpu}`);
  await saveShot(page, 'story-service-angelika-cpu-contact', `story named CPU lands ${cpuKindAtContact}`, measurements);
  (measurements[measurements.length - 1] as Record<string, unknown>).cpuContact = { kind: cpuKindAtContact, gap: cpuGapAtContact, hpBeforeCpu, hpAfterCpu };
  await waitIdle(page);

  // Angelika hurt in Story from a real Boxer standing Light (re-try past a readable guard if she blocks the first poke).
  const workerHpBefore = await hp(page, 'worker');
  let hurtCaptured = false;
  for (let attempt = 0; attempt < 10 && !hurtCaptured; attempt++) {
    await approachGap(page, 180, 'KeyD');
    await tapKey(page, 'KeyJ');
    for (let t = 0; t < 60; t++) {
      await page.clock.runFor(8);
      if ((await hp(page, 'worker')) < workerHpBefore) {
        expect(await attr(page, 'worker-reaction')).toBe('light');
        await saveShot(page, 'story-service-angelika-hurt', 'story service Angelika takes Boxer standing Light', measurements);
        hurtCaptured = true;
        break;
      }
    }
    if (!hurtCaptured) await waitIdle(page);
  }
  expect(hurtCaptured, 'a real Boxer standing Light hurts Angelika in Story').toBe(true);
  await waitIdle(page);

  // Story guard pose under real Boxer jab pressure.
  let sawGuard = false;
  for (let i = 0; i < 80 && !sawGuard; i++) {
    await tapKey(page, 'KeyJ');
    for (let t = 0; t < 80 && !sawGuard; t++) {
      await page.clock.runFor(8);
      const pose = await attr(page, 'worker-pose');
      if (pose === '7' || pose === '8' || (await attr(page, 'worker-block')) === 'true') sawGuard = true;
    }
    if (!sawGuard) await waitIdle(page);
  }
  expect(sawGuard, 'Story Angelika raises her guard under real Boxer jabs').toBe(true);
  await saveShot(page, 'story-service-angelika-guard', 'story service Angelika guard pose under real input', measurements);

  expect(errors).toEqual([]);
  writeFileSync(path.join(outDir, 'measurements-story.json'), JSON.stringify(measurements, null, 2) + '\n');
});
