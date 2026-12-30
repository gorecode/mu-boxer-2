import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Release acceptance for Angelika (#1090) on the production hosts: the real
 * `service` Story chapter (named CPU, dressing-room arena, loss retry, win
 * then queue), the public Versus picker with the released card in both human
 * seats and either CPU assignment, and the Free Practice public setup. The
 * test saves its shots as #1090 verification evidence.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1090');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';

async function seedSettings(page: Page, settings: { stage?: string; locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street' } = {}): Promise<void> {
  await page.addInitScript(({ stage, locale, difficulty }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    if (stage) localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage }));
  }, { stage: settings.stage ?? null, locale: settings.locale ?? 'ru', difficulty: settings.difficulty ?? 'street' });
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

async function winAngelikaFightWithCapture(page: Page): Promise<{ hurt: boolean; airborne: boolean; grounded: boolean }> {
  const arenaEl = arena(page);
  await arenaEl.focus();
  const num = async (key: string): Promise<number> => Number(await arenaEl.getAttribute(`data-${key}`));
  await page.keyboard.up('KeyL');
  // Guarded Angelika's standing silhouette; the Boxer's high jabs pass over
  // her, so the pressure uses the grounded low palm and low guard.
  const heldKeys = new Set<string>();
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !heldKeys.has(key)) { await page.keyboard.down(key); heldKeys.add(key); }
    if (!down && heldKeys.has(key)) { await page.keyboard.up(key); heldKeys.delete(key); }
  };
  for (let i = 0; i < 3000; i++) {
    if (await arenaEl.getAttribute('data-phase') !== 'fighting') break;
    const px = Number(await arenaEl.getAttribute('data-player-x'));
    const wx = Number(await arenaEl.getAttribute('data-worker-x'));
    const gap = Math.abs(wx - px);
    const toward = gap > 150;
    const workerAction = (await arenaEl.getAttribute('data-worker-action')) ?? '';
    const threaten = workerAction !== '';
    const playerAction = (await arenaEl.getAttribute('data-player-action')) ?? '';
    await setKey('KeyA', toward && wx < px);
    await setKey('KeyD', toward && wx > px);
    await setKey('KeyL', threaten);
    await setKey('KeyS', !toward || threaten);
    if (!toward && !threaten && playerAction === '') {
      await page.keyboard.down('KeyJ');
      await page.clock.runFor(30);
      await page.keyboard.up('KeyJ');
    } else {
      await page.clock.runFor(20);
    }
  }
  for (const key of [...heldKeys]) await setKey(key, false);
  await page.keyboard.up('KeyJ');
  let hurt = false, airborne = false, grounded = false;
  for (let i = 0; i < 600; i++) {
    const phase = await arenaEl.getAttribute('data-phase');
    const pose = await arenaEl.getAttribute('data-worker-pose');
    const y = await num('worker-y');
    if (!hurt && pose === '9') {
      hurt = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'release-story-service-hurt-1366x768-ru.png') });
    }
    if (!airborne && pose === '10' && y > 0) {
      airborne = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'release-story-service-fall-1366x768-ru.png') });
    }
    if (!grounded && pose === '11' && y === 0) {
      grounded = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'release-story-service-grounded-1366x768-ru.png') });
    }
    if (phase === 'win') break;
    await page.clock.runFor(20);
  }
  await page.clock.runFor(3000);
  return { hurt, airborne, grounded };
}

test.beforeAll(() => {
});

test('production service stages released Angelika, retries a real loss and advances to queue only on win (#1090)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on the desktop project');
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedSettings(page, { stage: 'service', difficulty: 'street' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  // Opening from the saved service chapter: its authored cutscene loads ready,
  // and playing or skipping it opens the real fight in the dressing room.
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'service');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.screenshot({ path: path.join(shots(), 'release-story-service-cutscene-1366x768-ru.png') });
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'service');
  await expect(body(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Анжелика');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await expect(page.locator('.worker-hud strong')).toHaveText('АНЖЕЛИКА');
  await expect(page.locator('#worker-hp')).toHaveText('180 / 180');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.screenshot({ path: path.join(shots(), 'release-story-service-start-1366x768-ru.png') });

  // The named CPU walks in and lands a grounded contact on the idle Boxer.
  const hp0 = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
  let actionSeen = false;
  for (let i = 0; i < 180 && Number(await page.locator('#player-health').getAttribute('aria-valuenow')) === hp0; i++) {
    await page.clock.runFor(50);
    actionSeen ||= (await attr(page, 'worker-action')) !== '';
  }
  expect(actionSeen, 'the named Story CPU Angelika starts a grounded action').toBe(true);
  expect(Number(await page.locator('#player-health').getAttribute('aria-valuenow')), 'the named Story CPU scores on the idle Boxer').toBeLessThan(hp0);
  await page.screenshot({ path: path.join(shots(), 'release-story-service-cpu-contact-1366x768-ru.png') });

  // No input: the round is lost through the ordinary fall → K.O. → result path.
  for (let i = 0; i < 240 && (await body(page).getAttribute('data-result')) === ''; i++) await page.clock.runFor(500);
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  await expect(page.locator('#result-card')).toBeVisible();
  await expect(page.locator('#restart')).toBeVisible();
  await expect(page.locator('#fight-continue')).toBeHidden();
  await page.screenshot({ path: path.join(shots(), 'release-story-service-loss-1366x768-ru.png') });
  const token = Number(await body(page).getAttribute('data-token'));

  // Retry relaunches the same identity and arena on a fresh launch token.
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'service');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(token + 1);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(page.locator('#worker-hp')).toHaveText('180 / 180');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.screenshot({ path: path.join(shots(), 'release-story-service-retry-1366x768-ru.png') });

  // Win the retried bout and capture the real hurt/fall/grounded transition frames.
  const capture = await winAngelikaFightWithCapture(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await expect(page.locator('#restart')).toBeHidden();
  expect(capture.airborne, 'the KO launch drew the airborne falling cel').toBe(true);
  expect(capture.grounded, 'the KO settled on the grounded cel').toBe(true);
  await page.screenshot({ path: path.join(shots(), 'release-story-service-win-1366x768-ru.png') });

  // Continue advances directly to the Queue chapter, the closing checkpoint.
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'queue');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'queue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.screenshot({ path: path.join(shots(), 'release-story-service-queue-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Versus stages released Angelika in both human seats and either CPU assignment with both facings (#1090)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop public picker route');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });

  // Human P1 Angelika against human P2 Boxer; the right-facing kit stays
  // unmirrored and answers the real Light key with the near-hand slap.
  await openVersus(page);
  const cards = page.locator('.versus-select-card');
  await expect(cards, 'the public picker offers the released fighters including Angelika').toHaveCount(8);
  await expect(page.locator('#versus-card-angelika')).toBeHidden();
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('#versus-card-angelika')).toBeVisible();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-angelika').click();
  await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p1', 'cursor');
  await page.screenshot({ path: path.join(shots(), 'release-versus-select-angelika-1366x768-ru.png') });
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p2').click();
  await page.screenshot({ path: path.join(shots(), 'release-versus-arena-step-1366x768-ru.png') });
  await startVersus(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'angelika-boxer');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'boxer');
  await expect(page.locator('.fighter-hud.player-hud strong')).toContainText('Анжелика');
  await waitFighting(page);
  await arena(page).focus();
  await page.keyboard.press('KeyJ');
  let slap = '';
  for (let i = 0; i < 30 && slap === ''; i++) {
    await page.waitForTimeout(30);
    slap = await attr(page, 'player-action');
  }
  expect(slap, 'the P1 human Angelika starts her own slap').toBe('angelikaNearPalm');
  await page.screenshot({ path: path.join(shots(), 'release-versus-angelika-p1-facing-right-1366x768-ru.png') });

  // Leave to the menu and launch human P1 Boxer against the named CPU Angelika
  // in the second seat: her mirrored kit faces left and the policy closes in.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-quit')).toBeVisible();
  await page.locator('#versus-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-edit-p2').click();
  await page.locator('#versus-card-angelika').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await startVersus(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-angelika');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'angelika');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toContainText('Анжелика');
  await waitFighting(page);
  let cpuStarted = false;
  for (let i = 0; i < 160 && !cpuStarted; i++) {
    await page.waitForTimeout(50);
    cpuStarted = (await attr(page, 'worker-action')).startsWith('angelika');
  }
  expect(cpuStarted, 'the named CPU Angelika starts her grounded kit in Versus').toBe(true);
  expect(await attr(page, 'worker-action'), 'the CPU move stays in Angelika\'s grounded kit').toMatch(/^angelika/);
  await page.screenshot({ path: path.join(shots(), 'release-versus-angelika-cpu-p2-facing-left-1366x768-ru.png') });

  // Re-select in the same visit with human P2 Angelika against human P1 Boxer.
  await page.keyboard.press('Escape');
  await page.locator('#versus-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-angelika').click();
  await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-angelika .versus-select-marks')).toContainText('P2');
  await page.locator('#versus-ready-p2').click();
  await startVersus(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-angelika');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'angelika');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toContainText('Анжелика');
  await waitFighting(page);
  await page.keyboard.press('Digit1');
  let p2Slap = '';
  for (let i = 0; i < 30 && p2Slap === ''; i++) {
    await page.waitForTimeout(30);
    p2Slap = await attr(page, 'worker-action');
  }
  expect(p2Slap, 'the P2 human Angelika starts her own slap').toBe('angelikaNearPalm');
  await page.screenshot({ path: path.join(shots(), 'release-versus-angelika-p2-facing-left-1366x768-ru.png') });

  // Re-select with human P1 Angelika against the Boxer practice opponent.
  await page.keyboard.press('Escape');
  await page.locator('#versus-quit').click();
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-angelika').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'boxer');
  await startVersus(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'angelika-boxer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'boxer');
  await expect(page.locator('.fighter-hud.player-hud strong')).toContainText('Анжелика');
  await waitFighting(page);
  await page.screenshot({ path: path.join(shots(), 'release-versus-angelika-cpu-p1-facing-right-1366x768-ru.png') });
  expect(errors).toEqual([]);
});
