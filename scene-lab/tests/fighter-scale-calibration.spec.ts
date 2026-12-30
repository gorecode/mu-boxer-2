import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Public visual and input acceptance for #1160: Angelika and Bandit render at
 * their calibrated runtime scale beside Boxer in Two Players and Free Practice,
 * with paired stance frames in the #1160 verification evidence, close
 * Boxer standing mid and lower contacts, far misses, both facings, and a
 * representative calibrated attack from each resized fighter with its guard
 * answer. Full viewport, 1366×768, RU, normal camera and HUD.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1160');
const afterShots = () => verificationDirectory(test.info(), 'issue-1160', 'after');
const SHORT = ['angelika', 'bandit'] as const;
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

/** Real held walk until the controlled seat reaches the requested close gap. */
async function approachToCloseGap(page: Page, target = 177, key = 'KeyD'): Promise<number> {
  const start = await positions(page);
  expect(Math.abs(start.workerX - start.playerX), 'the walk starts beyond the target gap').toBeGreaterThan(target);
  await page.keyboard.down(key);
  try {
    for (let i = 0; i < 900; i++) {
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
  const gap = (await positions(page)).gap;
  expect(gap, `the real walk reached the calibrated attack gap ${target}`).toBeLessThanOrEqual(target + 4);
  expect(gap, `the real walk stayed inside the calibrated attack gap ${target}`).toBeGreaterThan(target - 16);
  return gap;
}

/** Loads public Two Players at 1366×768 with the chosen P1/P2 characters and normal camera. */
async function openTwoPlayers(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1&lang=ru`);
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
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 120 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await expect(arena(page)).toHaveAttribute('data-player-character', p1Char);
  await expect(arena(page)).toHaveAttribute('data-worker-character', p2Char);
  await arena(page).focus();
}

/** Opens public Free Practice with Boxer as trainee and the chosen idle partner at the same 1366×768 frame. */
async function openFreePractice(page: Page, opponent: ShortId): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=1&lang=ru`);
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

async function standingJabContact(page: Page, beforeHp: number, screenshot?: string): Promise<void> {
  await tapKey(page, 'KeyJ');
  await runUntil(page, async () => (await hp(page, 'worker')) < beforeHp, 120, 8);
  expect(await attr(page, 'player-action'), 'the standing Light is still in its active jab drawing').toBe('jab');
  const cel = await attr(page, 'player-cel');
  if (cel !== '') expect(['active', 'settle']).toContain(cel);
  expect(await attr(page, 'worker-reaction'), 'the resized standing target takes the ordinary light reaction').toBe('light');
  expect(await hp(page, 'worker'), 'the close standing Light takes 9 HP').toBe(beforeHp - 9);
  if (screenshot) await page.screenshot({ path: path.join(shots(), screenshot) });
}
async function crouchKickContact(page: Page, beforeHp: number, screenshot?: string): Promise<void> {
  await pressDownKick(page);
  await runUntil(page, async () => (await hp(page, 'worker')) < beforeHp, 120, 8);
  expect(await attr(page, 'player-action')).toBe('crouchKick');
  expect(await attr(page, 'worker-reaction'), 'the lower strike keeps the light reaction').toBe('light');
  expect(await hp(page, 'worker'), 'close S+N takes 13 HP').toBe(beforeHp - 13);
  if (screenshot) await page.screenshot({ path: path.join(shots(), screenshot) });
}

test.describe('public paired stance frames after calibration', () => {
  for (const opponent of SHORT) {
    const maxHp = opponent === 'bandit' ? 240 : 180;
    test(`${opponent} stands as the approved shorter adult beside Boxer in Two Players and Free Practice`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'full viewport stance captures');
      test.setTimeout(180_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

      await openTwoPlayers(page, 'boxer', opponent);
      const versus = await positions(page);
      expect(versus.gap, 'Two Players stages the same 740 gap as the before frame').toBeGreaterThanOrEqual(730);
      expect(versus.gap).toBeLessThanOrEqual(750);
      expect(await hp(page, 'player')).toBe(200);
      expect(await hp(page, 'worker')).toBe(maxHp);
      expect(await attr(page, 'player-facing')).toBe('1');
      expect(await attr(page, 'worker-facing')).toBe('-1');
      await runUntil(page, async () => ((await page.locator('#timer').textContent()) ?? '').trim() === '88', 120, 16);
      await page.screenshot({ path: path.join(afterShots(), `two-players-${opponent}-stance-1366x768-ru.png`) });
      console.log(`[measurement] two-players ${opponent}: gap=${(await positions(page)).gap.toFixed(1)} hp=200/${maxHp} timer=${await page.locator('#timer').textContent()}`);

      await openFreePractice(page, opponent);
      const practice = await positions(page);
      expect(practice.gap, 'Free Practice stages the shared 230 marks').toBeGreaterThanOrEqual(220);
      expect(practice.gap).toBeLessThanOrEqual(240);
      expect(await hp(page, 'player')).toBe(200);
      expect(await hp(page, 'worker')).toBe(maxHp);
      await page.screenshot({ path: path.join(afterShots(), `free-practice-${opponent}-stance-1366x768-ru.png`) });

      await page.locator('#practice-free-swap').click();
      await runUntil(page, async () => (await attr(page, 'free-side')) === 'right', 400, 20);
      await page.clock.runFor(50);
      expect(await attr(page, 'player-facing'), 'the swapped Boxer faces left toward the partner').toBe('-1');
      const swapped = await positions(page);
      expect(swapped.gap, 'swapped Free Practice stages the same marks').toBeGreaterThanOrEqual(220);
      expect(swapped.gap).toBeLessThanOrEqual(240);
      await page.screenshot({ path: path.join(afterShots(), `free-practice-${opponent}-swapped-stance-1366x768-ru.png`) });
      console.log(`[measurement] free-practice ${opponent}: gap=${practice.gap.toFixed(1)} swappedGap=${swapped.gap.toFixed(1)} facing=${await attr(page, 'player-facing')}`);
      expect(errors).toEqual([]);
    });
  }
});

test.describe('public Boxer contact and miss on calibrated short opponents', () => {
  for (const opponent of SHORT) {
    const maxHp = opponent === 'bandit' ? 240 : 180;
    test(`Boxer close standing mid and lower strike contact ${opponent} in both facings and far attempts miss`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
      test.setTimeout(180_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await openFreePractice(page, opponent);
      const gap = await approachToCloseGap(page, 177);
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
      await runUntil(page, async () => ['jab', 'cross'].includes(await attr(page, 'player-action')) && ['active', 'settle'].includes(await attr(page, 'player-cel')), 120, 4);
      expect(['active', 'settle']).toContain(await attr(page, 'player-cel'));
      expect(await hp(page, 'worker'), 'far standing Light misses in Free Practice').toBe(maxHp);
      expect(await attr(page, 'worker-reaction'), 'the far standing miss leaves no reaction').toBe('');
      await page.screenshot({ path: path.join(shots(), `free-practice-${opponent}-far-miss-1366x768-ru.png`) });
      await waitIdle(page);
      await pressDownKick(page);
      await page.clock.runFor(500);
      expect(await hp(page, 'worker'), 'far S+N misses in Free Practice').toBe(maxHp);
      expect(await attr(page, 'worker-reaction'), 'the far low miss leaves no reaction').toBe('');
      await waitIdle(page);

      // Facing left: the swapped pair keeps both calibrated contacts readable.
      await page.locator('#practice-free-swap').click();
      await runUntil(page, async () => (await attr(page, 'free-side')) === 'right', 400, 20);
      await page.clock.runFor(50);
      expect(await attr(page, 'player-facing')).toBe('-1');
      const swappedGap = await approachToCloseGap(page, 177, 'KeyA');
      await standingJabContact(page, maxHp, `free-practice-${opponent}-swapped-standing-jab-contact-1366x768-ru.png`);
      console.log(`[measurement] free-practice ${opponent} swapped: gap=${swappedGap.toFixed(1)} standingJ hp=${maxHp}->${await hp(page, 'worker')} reaction=${await attr(page, 'worker-reaction')}`);
      await waitIdle(page);
      await runUntil(page, async () => (await hp(page, 'worker')) === maxHp, 300, 20);
      await approachToCloseGap(page, 177, 'KeyA');
      await crouchKickContact(page, maxHp, `free-practice-${opponent}-swapped-crouch-kick-contact-1366x768-ru.png`);
      expect(errors).toEqual([]);
    });
  }
});

test.describe('public resized fighter attacks and guard answers', () => {
  const CASES = [
    { opponent: 'angelika' as const, p1Key: 'KeyM', p2Key: 'Digit4', kind: 'angelikaRehearsalKick', targetGap: 320, damage: 12, p1Shot: 'angelika-rehearsal-kick-contact', p2Shot: 'angelika-rehearsal-kick-facing-left-contact' },
    { opponent: 'bandit' as const, p1Key: 'KeyJ', p2Key: 'Digit1', kind: 'banditNearStraight', targetGap: 190, damage: 9, p1Shot: 'bandit-near-straight-contact', p2Shot: 'bandit-near-straight-facing-left-contact' },
  ];
  for (const c of CASES) {
    test(`${c.opponent} calibrated attack contacts Boxer in both facings and standing guard holds it`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
      test.setTimeout(240_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

      // P1 resized fighter facing right against P2 Boxer.
      await openTwoPlayers(page, c.opponent, 'boxer');
      const p1Gap = await approachGap(page, c.targetGap, 'KeyD');
      await tapKey(page, c.p1Key);
      await runUntil(page, async () => (await hp(page, 'worker')) < 200, 180, 8);
      expect(await attr(page, 'player-action')).toBe(c.kind);
      expect(await attr(page, 'worker-reaction'), 'Boxer visibly reacts to the resized fighter contact').not.toBe('');
      expect(await hp(page, 'worker'), 'the resized attack deals its catalog damage').toBe(200 - c.damage);
      await page.screenshot({ path: path.join(shots(), `two-players-${c.p1Shot}-1366x768-ru.png`) });
      console.log(`[measurement] two-players ${c.opponent} attack: gap=${p1Gap.toFixed(1)} action=${c.kind} boxerHp=200->${await hp(page, 'worker')} reaction=${await attr(page, 'worker-reaction')}`);
      await waitIdle(page);

      // P2 resized fighter facing left against P1 Boxer with real P2 keys.
      await openTwoPlayers(page, 'boxer', c.opponent);
      expect(await attr(page, 'worker-facing')).toBe('-1');
      const p2Gap = await approachGap(page, c.targetGap, 'ArrowLeft');
      await tapKey(page, c.p2Key);
      await runUntil(page, async () => (await hp(page, 'player')) < 200, 180, 8);
      expect(await attr(page, 'worker-action')).toBe(c.kind);
      expect(await attr(page, 'player-reaction'), 'Boxer reacts in the facing-left exchange').not.toBe('');
      expect(await hp(page, 'player'), 'the facing-left resized attack deals its catalog damage').toBe(200 - c.damage);
      await page.screenshot({ path: path.join(shots(), `two-players-${c.p2Shot}-1366x768-ru.png`) });
      console.log(`[measurement] two-players ${c.opponent} facing-left attack: gap=${p2Gap.toFixed(1)} action=${c.kind} boxerHp=200->${await hp(page, 'player')} reaction=${await attr(page, 'player-reaction')}`);
      await waitIdle(page);

      // Standing guard holds the same resized attack for zero HP and visible blocking contact.
      await openTwoPlayers(page, c.opponent, 'boxer');
      const guardGap = await approachGap(page, c.targetGap, 'KeyD');
      await page.keyboard.down('Digit5');
      await page.clock.runFor(80);
      expect(await attr(page, 'worker-blocking')).toBe('true');
      await tapKey(page, c.p1Key);
      await runUntil(page, async () => (await attr(page, 'player-action')) === c.kind && ['active', 'settle'].includes(await attr(page, 'player-cel')), 180, 4);
      expect(await hp(page, 'worker'), 'standing guard holds the resized attack for zero HP').toBe(200);
      expect(await attr(page, 'worker-blocking')).toBe('true');
      await page.screenshot({ path: path.join(shots(), `two-players-${c.opponent}-attack-guarded-1366x768-ru.png`) });
      await page.keyboard.up('Digit5');
      await waitIdle(page);
      expect(await hp(page, 'worker'), 'standing guard keeps zero HP after the resized attack resolves').toBe(200);
      console.log(`[measurement] two-players ${c.opponent} guarded: gap=${guardGap.toFixed(1)} action=${c.kind} boxerHp=200 reaction=${await attr(page, 'worker-reaction')}`);
      expect(errors).toEqual([]);
    });
  }
});
