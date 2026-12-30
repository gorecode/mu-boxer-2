import { pinRoundSeed } from './round-seed.ts';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Release acceptance for Bandit (#1042) on the production hosts: the real
 * `bandit` Story chapter (named CPU, manager's office arena, loss retry, win
 * then epilogue and completion with no resumable save), readable counterplay on
 * both difficulty settings, and the public Versus picker with the released
 * card in both human seats and the CPU assignment. The test saves its shots
 * as #1042 verification evidence.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1042');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';

async function seedSettings(page: Page, settings: {
  stage?: 'bandit';
  locale?: 'ru' | 'en';
  difficulty?: 'warmup' | 'street';
} = {}): Promise<void> {
  await page.addInitScript(({ stage, locale, difficulty }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    if (stage) localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage }));
  }, { stage: settings.stage ?? null, locale: settings.locale ?? 'ru', difficulty: settings.difficulty ?? 'street' });
}

async function openStory(page: Page, difficulty: 'warmup' | 'street'): Promise<void> {
  await seedSettings(page, { stage: 'bandit', difficulty });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#continue')).toBeVisible();
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
}

async function enterStoryFight(page: Page, difficulty: 'warmup' | 'street', skip = true): Promise<void> {
  await openStory(page, difficulty);
  if (skip) await skipIntro(page);
  else await page.clock.runFor(duration('bandit') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  await expect(body(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бандит');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(page.locator('.worker-hud strong')).toHaveText('БАНДИТ');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

async function openVersus(page: Page): Promise<void> {
  await seedSettings(page);
  await page.goto(`${origin}/game.html?lang=ru`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
}

async function startVersus(page: Page): Promise<void> {
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
}

async function waitFighting(page: Page): Promise<void> {
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 20_000 }).toBe('fighting');
}

test.beforeAll(() => {
});

test('production bandit chapter stages released Bandit, retries a real loss, wins into the epilogue and completes with no resumable save (#1042)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on the desktop project');
  test.setTimeout(480_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openStory(page, 'street');
  await page.screenshot({ path: path.join(shots(), 'release-bandit-story-cutscene-1366x768-ru.png') });

  // Enter the real Story fight from the saved chapter cutscene.
  await enterStoryFight(page, 'street', true);
  await page.screenshot({ path: path.join(shots(), 'release-bandit-story-start-1366x768-ru.png') });

  // The named CPU closes and starts a visible attack.
  let attack = '';
  for (let i = 0; i < 400 && attack === ''; i++) {
    await page.clock.runFor(50);
    attack = await attr(page, 'worker-action');
  }
  expect(attack, 'the named Bandit CPU starts an attack').not.toBe('');
  await page.screenshot({ path: path.join(shots(), 'release-bandit-story-cpu-attack-1366x768-ru.png') });

  // An idle Boxer loses through the ordinary fall → K.O. → result path.
  for (let i = 0; i < 360 && (await body(page).getAttribute('data-result')) === ''; i++) await page.clock.runFor(500);
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(page.locator('#result-card')).toBeVisible();
  await expect(page.locator('#restart')).toBeVisible();
  await expect(page.locator('#fight-continue')).toBeHidden();
  await page.screenshot({ path: path.join(shots(), 'release-bandit-story-loss-1366x768-ru.png') });

  // Retry relaunches the same released identity and arena on a fresh token.
  const token = Number(await body(page).getAttribute('data-token'));
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(token + 1);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.screenshot({ path: path.join(shots(), 'release-bandit-story-retry-1366x768-ru.png') });

  // A win through real inputs advances directly into the existing epilogue.
  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await expect(page.locator('#restart')).toBeHidden();
  await page.screenshot({ path: path.join(shots(), 'release-bandit-story-win-1366x768-ru.png') });
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.screenshot({ path: path.join(shots(), 'release-bandit-story-epilogue-1366x768-ru.png') });

  // Playing the epilogue out clears the checkpoint and returns to a menu with no Continue.
  await page.clock.runFor(duration('epilogue') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'completed');
  expect(await page.evaluate(() => {
    const raw = localStorage.getItem('mu-boxer.campaign');
    return raw === null ? null : (JSON.parse(raw) as { stage?: string | null }).stage ?? null;
  })).toBeNull();
  await page.locator('#back-to-menu').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#continue')).toHaveCount(0);
  await page.screenshot({ path: path.join(shots(), 'release-bandit-menu-completed-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

for (const difficulty of ['warmup', 'street'] as const) {
  test(`production Bandit ${difficulty} CPU shows a readable attack, legal guard defense and usable response window (#1042)`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'production Story counterplay on the desktop project');
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await pinRoundSeed(page);
    await enterStoryFight(page, difficulty, true);

    // Wait for the named CPU to start its visible grounded attack, then raise
    // the legal low guard (held Down + Block) before the active window lands.
    let attack = '';
    for (let i = 0; i < 600 && attack === ''; i++) {
      await page.clock.runFor(10);
      attack = await attr(page, 'worker-action');
    }
    expect(attack, `${difficulty}: the Bandit CPU starts a visible attack`).not.toBe('');
    await page.screenshot({ path: path.join(shots(), `release-bandit-${difficulty}-attack-1366x768-ru.png`) });
    await page.keyboard.down('KeyS');
    await page.keyboard.down('KeyL');
    const hp0 = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
    let lowGuardSeen = false, guardShot = false, guarded = false;
    for (let i = 0; i < 400 && !guarded; i++) {
      await page.clock.runFor(10);
      const block = await attr(page, 'player-block');
      if (block === 'low') {
        lowGuardSeen = true;
        if (!guardShot) {
          guardShot = true;
          await page.screenshot({ path: path.join(shots(), `release-bandit-${difficulty}-guard-1366x768-ru.png`) });
        }
      }
      guarded = block === 'impact' || ((await attr(page, 'player-reaction')) === 'guard' && (await attr(page, 'worker-action')) !== '');
    }
    expect(lowGuardSeen, `${difficulty}: the held low guard draws and answers`).toBe(true);
    expect(guarded, `${difficulty}: the guard takes the Bandit contact`).toBe(true);
    expect(Number(await page.locator('#player-health').getAttribute('aria-valuenow')), `${difficulty}: the guarded attack deals no damage`).toBe(hp0);
    expect(await attr(page, 'worker-action'), `${difficulty}: the blocked Bandit clip is still recovering`).not.toBe('');

    // The recovery window after the guard contact lets the Boxer release block
    // and land its grounded low strike before the next CPU attack opens. A melee
    // block already stands inside strike reach; a blocked ranged floor wave leaves
    // Bandit in its post-cast response window further away, so the Boxer closes
    // into strike reach with real keys inside that window and then strikes.
    const workerHp = Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));
    await page.keyboard.up('KeyL');
    await page.keyboard.up('KeyS');
    let hit = false, strikePressed = false, nextAttackBeforeHit = false, castEnded = false;
    let heldDir: 'KeyA' | 'KeyD' | null = null;
    const setDir = async (key: 'KeyA' | 'KeyD' | null) => {
      if (heldDir === key) return;
      if (heldDir) await page.keyboard.up(heldDir);
      heldDir = key;
      if (heldDir) await page.keyboard.down(heldDir);
    };
    for (let i = 0; i < 450 && !hit && !nextAttackBeforeHit; i++) {
      await page.clock.runFor(10);
      const workerAction = await attr(page, 'worker-action');
      if (workerAction !== '') {
        // A fresh CPU attack after the original blocked clip closes the response window.
        if (castEnded) nextAttackBeforeHit = true;
        continue;
      }
      castEnded = true;
      const reaction = await attr(page, 'player-reaction'), blockState = await attr(page, 'player-block');
      const playerX = Number(await attr(page, 'player-x')), workerX = Number(await attr(page, 'worker-x'));
      const dist = Math.abs(workerX - playerX);
      if (reaction === '' && blockState === 'idle') {
        if (dist > 240 && !strikePressed) {
          await setDir(workerX > playerX ? 'KeyD' : 'KeyA');
        } else if (!strikePressed) {
          await setDir(null);
          await page.keyboard.down('KeyS');
          await page.clock.runFor(24);
          strikePressed = true;
          await page.keyboard.down('KeyJ');
          await page.clock.runFor(20);
          await page.keyboard.up('KeyJ');
          await page.keyboard.up('KeyS');
        }
      }
      hit = Number(await page.locator('#worker-health').getAttribute('aria-valuenow')) < workerHp;
    }
    await setDir(null);
    await page.keyboard.up('KeyS');
    expect(hit, `${difficulty}: the recovery response window lands a legal Boxer strike`).toBe(true);
    expect(nextAttackBeforeHit, `${difficulty}: strike lands before the next CPU attack opens`).toBe(false);
    await page.screenshot({ path: path.join(shots(), `release-bandit-${difficulty}-response-1366x768-ru.png`) });
    expect(errors).toEqual([]);
  });
}

test('public Versus offers released Bandit in both human seats and the CPU assignment (#1042)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop public picker route');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersus(page);
  const cards = page.locator('.versus-select-card');
  await expect(cards, 'the public picker offers the released roster').toHaveCount(8);
  await expect(page.locator('#versus-card-bandit')).toBeHidden();
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('#versus-card-bandit')).toBeVisible();
  await expect(page.locator('#versus-card-grandma')).toBeVisible();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-bandit').click();
  await expect(page.locator('#versus-card-bandit')).toHaveAttribute('data-p1', 'cursor');
  await page.screenshot({ path: path.join(shots(), 'release-versus-select-bandit-1366x768-ru.png') });
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p2').click();
  await page.screenshot({ path: path.join(shots(), 'release-versus-arena-step-1366x768-ru.png') });
  await startVersus(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'bandit-boxer');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'boxer');
  await expect(page.locator('.fighter-hud.player-hud strong')).toContainText('Бандит');
  await waitFighting(page);
  await arena(page).focus();
  await page.keyboard.press('KeyJ');
  let straight = '';
  for (let i = 0; i < 40 && straight === ''; i++) {
    await page.waitForTimeout(30);
    straight = await attr(page, 'player-action');
  }
  expect(straight, 'the P1 human Bandit starts the near-hand straight').toBe('banditNearStraight');
  await page.screenshot({ path: path.join(shots(), 'release-versus-bandit-p1-facing-right-1366x768-ru.png') });

  // Human P2 Bandit against human P1 Boxer.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-quit')).toBeVisible();
  await page.locator('#versus-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-bandit').click();
  await expect(page.locator('#versus-card-bandit')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-bandit .versus-select-marks')).toContainText('P2');
  await page.locator('#versus-ready-p2').click();
  await startVersus(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-bandit');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'bandit');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toContainText('Бандит');
  await waitFighting(page);
  await arena(page).focus();
  await page.keyboard.press('Digit1');
  let p2Straight = '';
  for (let i = 0; i < 40 && p2Straight === ''; i++) {
    await page.waitForTimeout(30);
    p2Straight = await attr(page, 'worker-action');
  }
  expect(p2Straight, 'the P2 human Bandit starts the near-hand straight').toBe('banditNearStraight');
  await page.screenshot({ path: path.join(shots(), 'release-versus-bandit-p2-facing-left-1366x768-ru.png') });

  // CPU P2 Bandit against the human P1 Boxer; the named policy opens its kit.
  await page.keyboard.press('Escape');
  await page.locator('#versus-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-edit-p2').click();
  await page.locator('#versus-card-bandit').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await startVersus(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-bandit');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'bandit');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toContainText('Бандит');
  await waitFighting(page);
  let cpuStarted = false, cpuAction = '';
  for (let i = 0; i < 200 && !cpuStarted; i++) {
    await page.waitForTimeout(50);
    cpuAction = await attr(page, 'worker-action');
    cpuStarted = cpuAction.startsWith('bandit');
  }
  expect(cpuStarted, 'the named CPU Bandit starts its grounded kit in Versus').toBe(true);
  await page.screenshot({ path: path.join(shots(), 'release-versus-bandit-cpu-p2-facing-left-1366x768-ru.png') });
  expect(errors).toEqual([]);
});
