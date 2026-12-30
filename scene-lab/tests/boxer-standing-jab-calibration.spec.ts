import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Public visual/input acceptance for #1134: Boxer's close standing Light
 * against the released short standing opponents in Two Players and Free
 * Practice. Real keyboard input stages the fighters, walks to the close gap,
 * presses the ordinary Light and down+Lead Kick inputs, and records the full
 * viewport with the normal camera and HUD as #1134 verification evidence.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1134');
const SHORT = ['angelika', 'grandma', 'bandit'] as const;
type ShortId = typeof SHORT[number];
test.use({ video: 'off' });


const arena = (page: Page) => page.locator('#arena');
const setup = (page: Page) => page.locator('#practice-free-setup');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const hp = async (page: Page, slot: 'player' | 'worker'): Promise<number> => Number((await page.locator(`#${slot}-hp`).textContent() ?? '').split('/')[0]!.trim());
const positions = async (page: Page) => ({
  playerX: Number(await attr(page, 'player-x')), workerX: Number(await attr(page, 'worker-x')),
  gap: Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x'))),
});
const runUntil = async (page: Page, read: () => Promise<boolean>, budget = 500, step = 8): Promise<void> => {
  for (let i = 0; i < budget && !(await read()); i++) await page.clock.runFor(step);
  expect(await read(), 'the expected fixed-step condition was reached').toBe(true);
};

/** Walks the controlled Boxer to the expected close center gap with a real held walk key. */
async function approachToCloseGap(page: Page, target = 177): Promise<number> {
  const start = await positions(page);
  const key = start.workerX > start.playerX ? 'KeyD' : 'KeyA';
  await page.keyboard.down(key);
  try {
    for (let i = 0; i < 800; i++) {
      const gap = (await positions(page)).gap;
      if (gap <= target + 1) break;
      await page.clock.runFor(4);
    }
  } finally {
    await page.keyboard.up(key);
  }
  const gap = (await positions(page)).gap;
  expect(gap, 'the real walk reached the requested close center gap').toBeGreaterThanOrEqual(target - 4);
  expect(gap, 'the real walk reached the requested close center gap').toBeLessThanOrEqual(target + 1.5);
  return gap;
}

async function tapKey(page: Page, key: string, hold = 16): Promise<void> {
  await page.keyboard.down(key);
  await page.clock.runFor(hold);
  await page.keyboard.up(key);
}

async function pressDownKick(page: Page): Promise<void> {
  await page.keyboard.down('KeyS');
  await page.clock.runFor(16);
  await page.keyboard.down('KeyN');
  await page.clock.runFor(16);
  await page.keyboard.up('KeyN');
  await page.keyboard.up('KeyS');
}

async function waitIdle(page: Page): Promise<void> {
  await runUntil(page, async () =>
    (await attr(page, 'player-action')) === '' && (await attr(page, 'worker-action')) === ''
    && (await attr(page, 'player-reaction')) === '' && (await attr(page, 'worker-reaction')) === ''
    && Number(await attr(page, 'player-stop')) < 0.01 && Number(await attr(page, 'worker-stop')) < 0.01, 300, 8);
}

/** Loads the public Two Players fight with Boxer in P1 and the chosen opponent in P2. */
async function openTwoPlayers(page: Page, opponent: string): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${opponent}`).click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 120 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', opponent);
  await arena(page).focus();
}

/** Opens the public Free Practice free session with Boxer as trainee and the chosen idle dummy. */
async function openFreePractice(page: Page, opponent: ShortId): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.25&lang=ru`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runUntil(page, async () => (await attr(page, 'practice-mode')) === 'free', 400, 20);
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(setup(page)).toBeVisible();
  await setup(page).locator(`[data-dummy=${opponent}]`).click();
  await runUntil(page, async () => (await attr(page, 'free-dummy')) === opponent, 400, 20);
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(setup(page)).toBeVisible();
  if ((await attr(page, 'free-player')) !== 'boxer') {
    await setup(page).locator('[data-player=boxer]').click();
    await runUntil(page, async () => (await attr(page, 'free-player')) === 'boxer', 400, 20);
    await page.clock.runFor(50);
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  }
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-free-player', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', opponent);
  await arena(page).focus();
}

/** Presses standing Light from neutral and captures the active calibrated contact once it changes HP. */
async function standingJabContact(page: Page, beforeHp: number, screenshot?: string): Promise<void> {
  await tapKey(page, 'KeyJ');
  await runUntil(page, async () => (await hp(page, 'worker')) < beforeHp, 120, 8);
  expect(await attr(page, 'player-action'), 'the standing Light is still in its active jab drawing').toBe('jab');
  const cel = await attr(page, 'player-cel');
  if (cel !== '') expect(['active', 'settle']).toContain(cel);
  expect(await attr(page, 'worker-reaction'), 'the short standing target takes the ordinary light reaction').toBe('light');
  expect(await hp(page, 'worker'), 'the close standing Light takes 9 HP').toBe(beforeHp - 9);
  if (screenshot) await page.screenshot({ path: path.join(shots(), screenshot) });
}

/** Waits for the close low kick contact and captures its active frame. */
async function crouchKickContact(page: Page, beforeHp: number, screenshot?: string): Promise<void> {
  await pressDownKick(page);
  await runUntil(page, async () => (await hp(page, 'worker')) < beforeHp, 120, 8);
  expect(await attr(page, 'player-action')).toBe('crouchKick');
  expect(await attr(page, 'worker-reaction')).toBe('light');
  expect(await hp(page, 'worker'), 'close S+N takes 13 HP').toBe(beforeHp - 13);
  if (screenshot) await page.screenshot({ path: path.join(shots(), screenshot) });
}

test.describe('public Two Players close standing jab', () => {
  for (const opponent of SHORT) {
    const maxHp = opponent === 'bandit' ? 240 : 180;
    test(`Boxer close standing Light lands on ${opponent} and far S+N misses`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await openTwoPlayers(page, opponent);
      const far = await positions(page);
      expect(far.gap, 'the public spawn starts beyond both standing reach bands').toBeGreaterThan(420);
      // S+N leaves the Light hand untouched, so the upcoming close Light stays the first jab.
      await pressDownKick(page);
      await page.clock.runFor(500);
      expect(await hp(page, 'worker'), 'S+N misses outside reach').toBe(maxHp);
      await waitIdle(page);

      const gap = await approachToCloseGap(page, 177);
      await page.screenshot({ path: path.join(shots(), `two-players-${opponent}-stance-1366x768-ru.png`) });
      await standingJabContact(page, maxHp, `two-players-${opponent}-standing-jab-contact-1366x768-ru.png`);
      console.log(`[measurement] two-players ${opponent}: farGap=${far.gap.toFixed(1)} gap=${gap.toFixed(1)} hp=${maxHp}->${await hp(page, 'worker')} reaction=${await attr(page, 'worker-reaction')}`);
      expect(errors).toEqual([]);
    });

    test(`Boxer standing Light misses ${opponent} from the public spawn`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await openTwoPlayers(page, opponent);
      const far = await positions(page);
      expect(far.gap).toBeGreaterThan(420);
      await tapKey(page, 'KeyJ');
      await page.clock.runFor(500);
      expect(await hp(page, 'worker'), 'standing Light misses outside reach').toBe(maxHp);
      expect(await attr(page, 'worker-reaction')).toBe('');
      expect(errors).toEqual([]);
    });
  }

  test('Boxer close standing Light keeps Worker as the standing positive control', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await openTwoPlayers(page, 'worker');
    const gap = await approachToCloseGap(page, 177);
    await page.screenshot({ path: path.join(shots(), 'two-players-worker-stance-1366x768-ru.png') });
    await tapKey(page, 'KeyJ');
    await runUntil(page, async () => (await hp(page, 'worker')) < 240, 120, 8);
    expect(await attr(page, 'worker-reaction')).toBe('light');
    expect(await hp(page, 'worker'), 'Worker keeps the ordinary 240->231 standing jab').toBe(231);
    await page.screenshot({ path: path.join(shots(), 'two-players-worker-standing-jab-contact-1366x768-ru.png') });
    console.log(`[measurement] two-players worker: gap=${gap.toFixed(1)} hp=240->${await hp(page, 'worker')} reaction=${await attr(page, 'worker-reaction')}`);
    expect(errors).toEqual([]);
  });
});

test.describe('public Free Practice close standing jab and low input', () => {
  for (const opponent of SHORT) {
    const maxHp = opponent === 'bandit' ? 240 : 180;
    test(`Boxer close J and S+N land on ${opponent}, restore and far misses work`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
      test.setTimeout(150_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await openFreePractice(page, opponent);
      await expect(page.locator('#player-hp')).toHaveText('200 / 200');
      await expect(page.locator('#worker-hp')).toHaveText(`${maxHp} / ${maxHp}`);
      const gap = await approachToCloseGap(page, 177);
      await page.screenshot({ path: path.join(shots(), `free-practice-${opponent}-stance-1366x768-ru.png`) });
      await standingJabContact(page, maxHp, `free-practice-${opponent}-standing-jab-contact-1366x768-ru.png`);
      console.log(`[measurement] free-practice ${opponent}: gap=${gap.toFixed(1)} standingJ hp=${maxHp}->${await hp(page, 'worker')} reaction=${await attr(page, 'worker-reaction')}`);
      await waitIdle(page);
      await runUntil(page, async () => (await hp(page, 'worker')) === maxHp, 300, 20);
      const closeGap = await approachToCloseGap(page, 177);
      await crouchKickContact(page, maxHp, `free-practice-${opponent}-crouch-kick-contact-1366x768-ru.png`);
      console.log(`[measurement] free-practice ${opponent}: gap=${closeGap.toFixed(1)} crouchKick hp=${maxHp}->${await hp(page, 'worker')} reaction=${await attr(page, 'worker-reaction')}`);
      await waitIdle(page);
      await runUntil(page, async () => (await hp(page, 'worker')) === maxHp, 300, 20);

      // Retreat with real input beyond both reach bands and confirm both inputs miss.
      await page.keyboard.down('KeyA');
      for (let i = 0; i < 500 && (await positions(page)).gap < 430; i++) await page.clock.runFor(8);
      await page.keyboard.up('KeyA');
      await page.clock.runFor(300);
      expect((await positions(page)).gap).toBeGreaterThan(420);
      await tapKey(page, 'KeyJ');
      await page.clock.runFor(500);
      expect(await hp(page, 'worker'), 'far standing Light misses in Free Practice').toBe(maxHp);
      await waitIdle(page);
      await pressDownKick(page);
      await page.clock.runFor(500);
      expect(await hp(page, 'worker'), 'far S+N misses in Free Practice').toBe(maxHp);
      expect(errors).toEqual([]);
    });
  }

  test('Free Practice swap keeps the calibrated close jab readable facing left', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await openFreePractice(page, 'angelika');
    await page.locator('#practice-free-swap').click();
    await runUntil(page, async () => (await attr(page, 'free-side')) === 'right', 400, 20);
    await page.clock.runFor(50);
    await expect(arena(page)).toHaveAttribute('data-free-side', 'right');
    const facing = await attr(page, 'player-facing');
    expect(facing, 'the swapped Boxer faces left toward the target').toBe('-1');
    const gap = await approachToCloseGap(page, 177);
    await page.screenshot({ path: path.join(shots(), 'free-practice-angelika-swapped-stance-1366x768-ru.png') });
    await standingJabContact(page, 180, 'free-practice-angelika-swapped-standing-jab-contact-1366x768-ru.png');
    console.log(`[measurement] free-practice angelika swapped: facing=${facing} gap=${gap.toFixed(1)} standingJ hp=180->${await hp(page, 'worker')} reaction=${await attr(page, 'worker-reaction')}`);
    expect(errors).toEqual([]);
  });
});
