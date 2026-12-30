import { pinRoundSeed } from './round-seed.ts';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';
import { FightSession } from '../src/fight/session.ts';
import { FightReplayRecorder, LOCAL_BUILD, serializeFightReplay } from '../src/fight/replay.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { grandmaFightPlan } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Release acceptance for Grandma (#1020) on the production hosts: the real
 * `queue` Story chapter in the `mfc-queue` arena (normal and skip entry, the
 * named CPU across multiple exchanges, Retry after a real loss, a real victory
 * advancing to `bandit`, and Ticket No. 111 defense or avoidance answered in
 * the special opening on Warmup and Street), public Versus in PvP P1/P2 and
 * Versus against CPU on either selection, both Free Practice roles, and
 * replay / saved-practice identity survival. The test saves screenshots as
 * #1020 verification evidence.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1020');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;

async function seedStory(page: Page, options: { difficulty?: 'warmup' | 'street'; locale?: 'ru' | 'en'; camera?: boolean } = {}): Promise<void> {
  const difficulty = options.difficulty ?? 'street';
  const locale = options.locale ?? 'ru';
  const cameraEnabled = options.camera !== false;
  await page.addInitScript(({ difficulty: diff, locale: lang, cameraEnabled: cam }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: lang, difficulty: diff, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: cam },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'queue' }));
  }, { difficulty, locale, cameraEnabled });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function expectStoryGrandmaShell(page: Page): Promise<void> {
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'queue');
  await expect(body(page)).toHaveAttribute('data-arena', 'mfc-queue');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'queue');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'mfc-queue');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бабка');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-queue');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(page.locator('.worker-hud strong')).toHaveText('БАБКА');
  await expect(page.locator('#worker-hp')).toHaveText('180 / 180');
}

test.beforeAll(() => {
});

test('public Story normal entry stages Grandma in mfc-queue, runs the named CPU across exchanges, retries a real loss and wins to bandit (#1020)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on the desktop project');
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedStory(page, { difficulty: 'street' });

  // Normal cutscene completion (no skip): the authored Queue cutscene plays out into the fight.
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'queue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await expect(cutscene(page)).toHaveAttribute('data-playing', 'true');
  await page.screenshot({ path: path.join(shots(), 'release-story-queue-cutscene-1366x768-ru.png') });
  await page.clock.runFor(duration('queue') + 500);
  await expectStoryGrandmaShell(page);
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.screenshot({ path: path.join(shots(), 'release-story-queue-start-1366x768-ru.png') });

  // Named CPU in the real encounter across multiple exchanges with an idle Boxer:
  // observe distinct authored starts and multiple resolved CPU contacts.
  const kinds = new Set<string>();
  let prevAction = '', prevWTime = 0, starts = 0, hpDrops = 0, prevHp = 200;
  for (let i = 0; i < 240 && (await body(page).getAttribute('data-result')) === ''; i++) {
    await page.clock.runFor(500);
    const wAction = await attr(page, 'worker-action');
    const wTime = Number(await attr(page, 'worker-action-time'));
    const playerHp = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
    if (wAction && (wAction !== prevAction || wTime < prevWTime || prevAction === '')) {
      starts++;
      kinds.add(wAction);
    }
    prevAction = wAction;
    prevWTime = wTime;
    if (playerHp < prevHp) hpDrops++;
    prevHp = playerHp;
  }
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  expect(starts, 'the named Grandma CPU starts multiple actions across the real Story encounter').toBeGreaterThanOrEqual(3);
  expect(kinds.size, `the named Grandma CPU varies its kit across exchanges (${[...kinds].join(', ')})`).toBeGreaterThanOrEqual(2);
  expect(hpDrops, 'multiple contacts scored across exchanges').toBeGreaterThanOrEqual(2);
  await expect(page.locator('#result-card')).toBeVisible();
  await expect(page.locator('#restart')).toBeVisible();
  await expect(page.locator('#fight-continue')).toBeHidden();
  await page.screenshot({ path: path.join(shots(), 'release-story-queue-loss-1366x768-ru.png') });
  const token = Number(await body(page).getAttribute('data-token'));

  // Retry relaunches the same released identity and arena on a fresh launch token.
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'queue');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(token + 1);
  await expectStoryGrandmaShell(page);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.screenshot({ path: path.join(shots(), 'release-story-queue-retry-1366x768-ru.png') });

  // Win the retried bout with real keyboard input and capture reaction / fall / grounded cels.
  await arena(page).focus();
  const held = new Set<string>();
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !held.has(key)) { await page.keyboard.down(key); held.add(key); }
    if (!down && held.has(key)) { await page.keyboard.up(key); held.delete(key); }
  };
  let hurtShot = false, airborneShot = false, groundedShot = false;
  for (let i = 0; i < 8000; i++) {
    const snap = await arena(page).evaluate(el => ({
      phase: el.dataset.phase ?? '', pose: el.dataset.workerPose ?? '', y: Number(el.dataset.workerY ?? 0),
      playerX: Number(el.dataset.playerX ?? 0), workerX: Number(el.dataset.workerX ?? 0),
      playerY: Number(el.dataset.playerY ?? 0), playerGuard: Number(el.dataset.playerGuard ?? 100),
      playerAction: el.dataset.playerAction ?? '', playerReaction: el.dataset.playerReaction ?? '',
      workerAction: el.dataset.workerAction ?? '', workerActionTime: Number(el.dataset.workerActionTime ?? 0),
    }));
    if (!hurtShot && snap.pose === '9') {
      hurtShot = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'release-story-queue-hurt-1366x768-ru.png') });
    }
    if (!airborneShot && snap.pose === '10' && snap.y > 0) {
      airborneShot = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'release-story-queue-fall-1366x768-ru.png') });
    }
    if (!groundedShot && snap.pose === '11' && snap.y === 0) {
      groundedShot = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'release-story-queue-grounded-1366x768-ru.png') });
    }
    if (snap.phase !== 'fighting' && snap.phase !== 'ending') break;
    if (snap.phase === 'fighting') {
      const plan = grandmaFightPlan(snap);
      await setKey('KeyA', plan.left);
      await setKey('KeyD', plan.right);
      await setKey('KeyS', plan.down);
      await setKey('KeyL', plan.block);
      if (plan.rearKick) {
        for (const key of [...held]) await setKey(key, false);
        await page.keyboard.down('KeyM');
        await page.clock.runFor(30);
        await page.keyboard.up('KeyM');
        await page.clock.runFor(15);
      } else {
        await page.clock.runFor(20);
      }
    } else {
      for (const key of [...held]) await setKey(key, false);
      await page.clock.runFor(20);
    }
  }
  for (const key of [...held]) await setKey(key, false);
  await page.keyboard.up('KeyM');
  for (let i = 0; i < 120 && (await arena(page).getAttribute('data-phase')) === 'ending'; i++) await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  expect(airborneShot, 'the KO drew the airborne falling cel').toBe(true);
  expect(groundedShot, 'the KO settled on the grounded cel').toBe(true);
  await expect(page.locator('#fight-continue')).toBeVisible();
  await expect(page.locator('#restart')).toBeHidden();
  await page.screenshot({ path: path.join(shots(), 'release-story-queue-win-1366x768-ru.png') });

  // Continue advances directly to the Bandit chapter and stores that checkpoint.
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(await page.evaluate(() => localStorage.getItem('mu-boxer.campaign'))).toContain('"stage":"bandit"');
  await page.screenshot({ path: path.join(shots(), 'release-story-queue-next-bandit-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

for (const difficulty of ['warmup', 'street'] as const) {
  for (const mode of ['block', 'crouch-avoid'] as const) {
    test(`public Queue skip entry: Ticket No. 111 ${mode} and answer in the resulting opening on ${difficulty} (#1020)`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'keyboard Story counterplay on the desktop project');
      test.setTimeout(240_000);
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize({ width: 1366, height: 768 });
      await pinRoundSeed(page);
      await seedStory(page, { difficulty, camera: false });
      await page.locator('#continue').click();
      await expect(cutscene(page)).toHaveAttribute('data-scene', 'queue');
      await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
      await skipIntro(page);
      await expectStoryGrandmaShell(page);
      await expect(arena(page)).toHaveAttribute('data-difficulty', difficulty);
      await page.clock.runFor(1800);
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
      await arena(page).focus();

      const held = new Set<string>();
      const setKey = async (key: string, down: boolean): Promise<void> => {
        if (down && !held.has(key)) { await page.keyboard.down(key); held.add(key); }
        if (!down && held.has(key)) { await page.keyboard.up(key); held.delete(key); }
      };
      const applyKeys = async (keys: { left?: boolean; right?: boolean; down?: boolean; block?: boolean }): Promise<void> => {
        await setKey('KeyA', keys.left === true);
        await setKey('KeyD', keys.right === true);
        await setKey('KeyS', keys.down === true);
        await setKey('KeyL', keys.block === true);
      };

      let cueSeen = false, flightSeen = false, defended = false, answered = false, guardDamaged = false;
      let hpAtDefense = 0, grandmaHpAtDefense = 0, flightShot = false, answerShot = false, recoveryPresses = 0, flightStartX = 0;

      for (let iter = 0; iter < 12_000 && !answered; iter++) {
        const snap = await arena(page).evaluate(el => ({
          phase: el.dataset.phase ?? '',
          playerX: Number(el.dataset.playerX ?? 0), workerX: Number(el.dataset.workerX ?? 0),
          playerY: Number(el.dataset.playerY ?? 0), playerGuard: Number(el.dataset.playerGuard ?? 100),
          playerAction: el.dataset.playerAction ?? '', playerReaction: el.dataset.playerReaction ?? '',
          workerAction: el.dataset.workerAction ?? '', workerActionTime: Number(el.dataset.workerActionTime ?? 0),
          tickets: Number(el.dataset.tickets ?? 0), ticketX: Number(el.dataset.ticketX ?? 0),
          pBlock: el.dataset.playerBlock ?? '',
        }));
        if (snap.phase !== 'fighting') break;
        const playerHp = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
        const grandmaHp = Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));
        if (snap.playerGuard < 100) guardDamaged = true;

        if (!cueSeen) {
          const gap = Math.abs(snap.workerX - snap.playerX);
          const tr = snap.workerX > snap.playerX;
          if (gap < 430 && snap.workerAction === '') await applyKeys({ right: !tr, left: tr });
          else if (gap > 680 && snap.workerAction === '') await applyKeys({ right: tr, left: !tr });
          else await applyKeys({});
          await page.clock.runFor(20);
          if (snap.workerAction === 'grandmaTicket') cueSeen = true;
          continue;
        }

        if (!defended) {
          if (snap.tickets > 0) {
            if (!flightSeen) flightStartX = snap.ticketX;
            flightSeen = true;
            if (!flightShot && Math.abs(snap.ticketX - flightStartX) >= 110
                && Math.abs(snap.ticketX - snap.playerX) > 100) {
              flightShot = true;
              await applyKeys(mode === 'block' ? { block: true } : { down: true });
              await page.screenshot({ path: path.join(shots(), `release-story-queue-ticket-flight-${difficulty}-${mode}-1366x768-ru.png`) });
            }
          }
          if (mode === 'block') {
            await applyKeys({ block: true });
            await page.clock.runFor(20);
            const after = await arena(page).evaluate(el => ({
              tickets: Number(el.dataset.tickets ?? 0), reaction: el.dataset.playerReaction ?? '', guardState: el.dataset.playerBlock ?? '',
            }));
            const guardAfter = Number(await page.locator('#player-guard').getAttribute('aria-valuenow'));
            const blockedImpact = snap.playerReaction === 'guard' || after.reaction === 'guard'
              || after.guardState.startsWith('impact') || (guardAfter < 100 && flightSeen);
            if (blockedImpact && after.tickets === 0) {
              defended = true;
              hpAtDefense = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
              grandmaHpAtDefense = Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));
            }
          } else {
            await applyKeys({ down: true });
            await page.clock.runFor(20);
            const ticketsAfter = Number(await arena(page).getAttribute('data-tickets'));
            if (flightSeen && ticketsAfter === 0 && playerHp === 200) {
              defended = true;
              hpAtDefense = playerHp;
              grandmaHpAtDefense = grandmaHp;
            }
          }
          continue;
        }

        // Answer during the resulting opening: the same recovery-aware plan
        // presses the standing rear kick while her action still pins her guard.
        const plan = grandmaFightPlan(snap);
        await applyKeys({ left: plan.left, right: plan.right, down: plan.down, block: plan.block });
        if (plan.rearKick) {
          recoveryPresses++;
          await applyKeys({});
          await page.keyboard.down('KeyM');
          await page.clock.runFor(30);
          await page.keyboard.up('KeyM');
          await page.clock.runFor(15);
        } else {
          await page.clock.runFor(20);
        }
        const currentGrandmaHp = Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));
        if (currentGrandmaHp < grandmaHpAtDefense) {
          answered = true;
          answerShot = true;
          await page.screenshot({ path: path.join(shots(), `release-story-queue-answer-${difficulty}-${mode}-1366x768-ru.png`) });
        }
      }
      for (const key of [...held]) await setKey(key, false);

      expect(cueSeen, `${difficulty} ${mode}: Ticket No. 111 cue observed`).toBe(true);
      expect(flightSeen, `${difficulty} ${mode}: flying ticket observed`).toBe(true);
      expect(defended, `${difficulty} ${mode}: ticket successfully defended/avoided`).toBe(true);
      expect(hpAtDefense, `${difficulty} ${mode}: defense/avoidance cost no health`).toBe(200);
      expect(guardDamaged || mode === 'crouch-avoid', `${difficulty} ${mode}: block contact or clean avoidance recorded`).toBe(true);
      expect(recoveryPresses, `${difficulty} ${mode}: answers were initiated inside her unguardable recovery`).toBeGreaterThanOrEqual(1);
      expect(answered, `${difficulty} ${mode}: Boxer landed an answer on Grandma in the opening`).toBe(true);
      expect(answerShot).toBe(true);
      expect(errors).toEqual([]);
    });
  }
}

async function openVersus(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?lang=ru`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
}

async function startVersusMatch(page: Page): Promise<void> {
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
}

async function waitVersusFighting(page: Page): Promise<void> {
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 20_000 }).toBe('fighting');
}

async function leaveVersusToMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-quit')).toBeVisible();
  await page.locator('#versus-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

test('public Versus stages released Grandma in PvP P1 and P2 and Versus against CPU on player and CPU picks (#1020)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop public picker route');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));

  // 1. Human P1 Grandma vs human P2 Boxer: right-facing kit, unmirrored, answers real keyboard Light.
  await openVersus(page);
  const cards = page.locator('.versus-select-card');
  await expect(cards).toHaveCount(8);
  await expect(page.locator('#versus-card-grandma')).toBeHidden();
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('#versus-card-grandma')).toBeVisible();
  await expect(page.locator('#versus-card-grandma img')).toHaveJSProperty('complete', true);
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-grandma').click();
  await expect(page.locator('#versus-card-grandma')).toHaveAttribute('data-p1', 'cursor');
  await page.locator('#versus-seat-p1').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots(), 'release-versus-select-grandma-1366x768-ru.png') });
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p2').click();
  await startVersusMatch(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'grandma-boxer');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'boxer');
  await expect(page.locator('.fighter-hud.player-hud strong')).toContainText('Бабка');
  await waitVersusFighting(page);
  await arena(page).focus();
  await page.keyboard.press('KeyJ');
  let p1Move = '';
  for (let i = 0; i < 40 && p1Move === ''; i++) {
    await page.waitForTimeout(30);
    p1Move = await attr(page, 'player-action');
  }
  expect(p1Move).toBe('grandmaNearPalm');
  expect(Number(await attr(page, 'player-x'))).toBeLessThan(Number(await attr(page, 'worker-x')));
  await page.screenshot({ path: path.join(shots(), 'release-versus-grandma-p1-facing-right-1366x768-ru.png') });

  // 2. Versus against CPU with player Grandma picked for P1: runs human Grandma against AI Boxer.
  await leaveVersusToMenu(page);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-grandma').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'boxer');
  await startVersusMatch(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'grandma-boxer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page)).not.toHaveAttribute('data-player-pose', '');
  await expect(page.locator('.fighter-hud.player-hud strong')).toContainText('Бабка');
  await waitVersusFighting(page);
  await page.screenshot({ path: path.join(shots(), 'release-versus-grandma-cpu-p1-facing-right-1366x768-ru.png') });

  // 3. Human P2 Grandma vs human P1 Boxer: mirrored kit faces left, answers real P2 keyboard Light.
  await leaveVersusToMenu(page);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-grandma').click();
  await expect(page.locator('#versus-card-grandma')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-grandma .versus-select-marks')).toContainText('P2');
  await page.locator('#versus-ready-p2').click();
  await startVersusMatch(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-grandma');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  await expect(arena(page)).not.toHaveAttribute('data-worker-pose', '');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toContainText('Бабка');
  await waitVersusFighting(page);
  expect(Number(await attr(page, 'worker-x'))).toBeGreaterThan(Number(await attr(page, 'player-x')));
  await page.keyboard.press('Digit1');
  let p2Move = '';
  for (let i = 0; i < 40 && p2Move === ''; i++) {
    await page.waitForTimeout(30);
    p2Move = await attr(page, 'worker-action');
  }
  expect(p2Move).toBe('grandmaNearPalm');
  await page.screenshot({ path: path.join(shots(), 'release-versus-grandma-p2-facing-left-1366x768-ru.png') });

  // 4. Versus against CPU with CPU Grandma picked for P2: named CPU runs her policy on the mirrored seat.
  await leaveVersusToMenu(page);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'grandma');
  await startVersusMatch(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-grandma');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'grandma');
  await expect(arena(page)).not.toHaveAttribute('data-worker-pose', '');
  await waitVersusFighting(page);
  let cpuAction = '';
  for (let i = 0; i < 200 && !cpuAction.startsWith('grandma'); i++) {
    await page.waitForTimeout(50);
    cpuAction = await attr(page, 'worker-action');
  }
  expect(cpuAction, 'the named Grandma CPU starts her authored kit in Versus CPU mode').toMatch(/^grandma/);
  await page.screenshot({ path: path.join(shots(), 'release-versus-grandma-cpu-p2-facing-left-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('Free Practice offers released Grandma in both roles with her own kit and CPU recipe, and keeps identity in saved moments (#1020)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard Free Practice route');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.25`);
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
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  const setup = page.locator('#practice-free-setup');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=grandma]').click();
  await runTo(() => freeAttr('player'), 'grandma');
  await expect(setup).toBeVisible();
  await setup.locator('[data-dummy=grandma]').click();
  await runTo(() => freeAttr('dummy'), 'grandma');
  await expect(setup).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'grandma');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('БАБКА');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toHaveText('БАБКА');
  await expect(page.locator('#worker-hp')).toHaveText('180 / 180');
  await expect(page.locator('#player-hp')).toHaveText('180 / 180');
  await page.screenshot({ path: path.join(shots(), 'release-free-practice-grandma-both-1366x768-ru.png') });

  // CPU recipe runs the named Grandma policy, not the neutral note.
  await setup.locator('[data-mode=cpu]').click();
  await runTo(() => freeAttr('dummy-mode'), 'cpu');
  await expect(setup.locator('[data-mode=cpu]')).toBeEnabled();
  await expect(page.locator('#practice-free-ai-note')).toBeHidden();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await runTo(() => attr(page, 'worker-action').then(kind => kind.startsWith('grandma') ? 'yes' : ''), 'yes');
  await expect(arena(page)).toHaveAttribute('data-worker-action', /^grandma/);
  await page.screenshot({ path: path.join(shots(), 'release-free-practice-grandma-cpu-1366x768-ru.png') });

  // Swap both roles through the real swap control: trainee becomes partner and vice versa.
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-mode=idle]').click();
  await runTo(() => freeAttr('dummy-mode'), 'idle');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await page.keyboard.press('j');
  let traineeMove = '';
  for (let i = 0; i < 40 && !traineeMove; i++) {
    await page.clock.runFor(30);
    traineeMove = await attr(page, 'player-action');
  }
  expect(traineeMove).toBe('grandmaNearPalm');

  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=boxer]').click();
  await runTo(() => freeAttr('player'), 'boxer');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'grandma');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toHaveText('БАБКА');

  // Saved-practice moment roundtrip on the training host preserves the Grandma partner identity.
  await page.clock.install({ time: new Date('2026-12-24T11:00:00Z') });
  await page.goto(`${origin}/fight.html?renderScale=0.25`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('boxer');
  await page.locator('#lineup-p2').selectOption('grandma');
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-training', 'true');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'grandma');
  await page.locator('#training-dummy').selectOption('cpu');
  await page.clock.runFor(600);
  await expect(page.locator('#training-export')).toBeEnabled();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#training-export').click();
  const download = await downloadPromise;
  const momentPath = (await download.path())!;
  await expect(page.locator('#training-status')).toContainText('Файл момента сохранён.');

  await page.locator('#training-dummy').selectOption('idle');
  await expect(page.locator('#training-dummy')).toHaveValue('idle');
  const chooserPromise = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooserPromise).setFiles(momentPath);
  await expect(page.locator('#training-status')).not.toContainText('Файл момента сохранён.');
  await expect(page.locator('#training-dummy')).toHaveValue('cpu');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(page.locator('.worker-hud strong')).toHaveText('БАБКА');
  await expect(page.locator('#worker-hp')).toHaveText('180 / 180');
  await page.screenshot({ path: path.join(shots(), 'release-moment-restored-grandma-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('replay host reproduces a recorded Grandma fight with matching verification and identity (#1020)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop replay route');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });

  const match = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } } as const;
  const build = process.env.GITHUB_SHA || LOCAL_BUILD;
  const session = new FightSession('street', false, undefined, undefined, match);
  const recorder = new FightReplayRecorder(
    { difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build },
    session.profile(),
  );
  session.start();
  recorder.transition('start');
  for (let i = 0; i < 1200; i++) {
    const frame = { left: false, right: false, down: false, up: false, block: false };
    const sample = i >= 300 && i < 340
      ? { held: { ...frame, right: true }, events: [], jump: false, dodge: false }
      : { held: frame, events: i === 340 ? [{ type: 'press' as const, button: 'light' as const }] : [], jump: false, dodge: false };
    session.stepFrame(sample);
    recorder.record(session.state, sample);
  }
  session.pause();
  recorder.transition('pause');
  const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
  session.dispose();

  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/replay.html`);
  await expect(page.locator('#replay-file')).toBeVisible();
  await page.locator('#replay-file').setInputFiles({ name: 'grandma-replay.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-status')).toContainText('СОВПАЛО');
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-total', '1200');

  const hud = page.locator('#replay-hud');
  await expect(hud.locator('[data-seat="p1"] strong')).toHaveText('БОКСЁР');
  await expect(hud.locator('[data-seat="p2"]')).toHaveAttribute('data-fighter', 'grandma');
  await expect(hud.locator('[data-seat="p2"] strong')).toHaveText('БАБКА');
  await expect(hud.locator('[data-seat="p2"] .seat-hp')).toHaveText('180 / 180');

  // Play into the recorded exchanges and verify the runner advances while verification still matches.
  await page.locator('#replay-play').click();
  await page.clock.runFor(2500);
  await page.locator('#replay-play').click();
  expect(Number(await page.locator('#replay-arena').getAttribute('data-step'))).toBeGreaterThan(100);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await page.locator('#replay-arena').screenshot({ path: path.join(shots(), 'release-replay-grandma-1366x768-ru.png') });
  expect(errors).toEqual([]);
});
