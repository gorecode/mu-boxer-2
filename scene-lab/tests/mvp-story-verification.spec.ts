import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';
import { skipIntro } from './cutscene-input.ts';
import {
  Keys, playAngelika, playAnimator, playBandit, playGrandma, playOfficer, playSlider, playWorker,
  type StageResult,
} from './mvp-story-verification-helpers.ts';
import { storyEvidencePath } from './verification-frames.ts';

/**
 * MVP Story campaign verification (#1117): one fresh campaign on Warmup and
 * one on Street through the production game route with the seven real fighters.
 * Each bout records the opponent, its characteristic threat/cue, a successful
 * defense or evasion, the answer window and the finished result. A normal run
 * writes the record and short screenshots into that test's Playwright output
 * directory; MVP_STORY_VERIFICATION_DIR redirects them to
 * docs/verification/issue-1117 for an explicit refresh of the committed
 * evidence (#1154).
 */
const origin = harness.previewBase;
const KEEP_CAPTURES = new Set([
  'worker-defense', 'precinct-shot-blocked', 'precinct-dog-guard', 'animator-defense',
  'slider-defense', 'slider-street-mistake', 'service-defense', 'queue-defense', 'bandit-defense',
]);
test.use({ video: 'off' });

async function shot(page: Page, outDir: string, name: string): Promise<void> {
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), type: 'jpeg', quality: 82 });
}

const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;

interface StageMeta {
  stage: 'worker' | 'precinct' | 'animator' | 'slider' | 'service' | 'queue' | 'bandit';
  character: string;
  opponentName: string;
  arena: string;
  hudName: string;
  play: typeof playWorker;
}
const STAGES: readonly StageMeta[] = [
  { stage: 'worker', character: 'worker', opponentName: 'Рабочий', arena: 'courtyard', hudName: 'РАБОЧИЙ', play: playWorker },
  { stage: 'precinct', character: 'officer', opponentName: 'Участковый', arena: 'precinct-office', hudName: 'УЧАСТКОВЫЙ', play: playOfficer },
  { stage: 'animator', character: 'animator', opponentName: 'Аниматор', arena: 'shopfront', hudName: 'АНИМАТОР', play: playAnimator },
  { stage: 'slider', character: 'slider', opponentName: 'Неформал', arena: 'underpass', hudName: 'НЕФОРМАЛ', play: playSlider },
  { stage: 'service', character: 'angelika', opponentName: 'Анжелика', arena: 'dressing-room', hudName: 'АНЖЕЛИКА', play: playAngelika },
  { stage: 'queue', character: 'grandma', opponentName: 'Бабка', arena: 'mfc-queue', hudName: 'БАБКА', play: playGrandma },
  { stage: 'bandit', character: 'bandit', opponentName: 'Бандит', arena: 'mfc-manager-office', hudName: 'БАНДИТ', play: playBandit },
];
const nextStageOf = (stage: string): string => {
  const order = ['prologue', 'worker', 'precinct', 'animator', 'slider', 'service', 'queue', 'bandit', 'epilogue'];
  return order[order.indexOf(stage) + 1]!;
};

async function storedCampaign(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('mu-boxer.campaign');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { stage?: string | null };
      return parsed.stage ?? null;
    } catch {
      return null;
    }
  });
}

async function waitForFighting(page: Page): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  for (let i = 0; i < 400 && (await arena(page).getAttribute('data-phase')) !== 'fighting'; i++) {
    await page.clock.runFor(20);
  }
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

async function verifyFightShell(page: Page, meta: StageMeta, difficulty: 'warmup' | 'street'): Promise<Record<string, unknown>> {
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', meta.stage);
  await expect(body(page)).toHaveAttribute('data-opponent', meta.opponentName);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', meta.stage);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', meta.arena);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', meta.character);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', meta.opponentName);
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('.worker-hud strong')).toHaveText(meta.hudName);
  await waitForFighting(page);
  await expect(arena(page)).toHaveAttribute('data-arena', meta.arena);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', meta.character);
  await expect(arena(page)).toHaveAttribute('data-difficulty', difficulty);
  return {
    screen: 'fight', stage: meta.stage, arena: meta.arena, opponentCharacter: meta.character, opponentName: meta.opponentName,
    hudName: meta.hudName, temporary: false, token: Number(await body(page).getAttribute('data-token')),
  };
}

async function idleLossAndRetry(page: Page, outDir: string, meta: StageMeta, difficulty: 'warmup' | 'street'): Promise<Record<string, unknown>> {
  const tokenBefore = Number(await body(page).getAttribute('data-token'));
  for (let i = 0; i < 900; i++) {
    if ((await body(page).getAttribute('data-result')) === 'loss') break;
    await page.clock.runFor(100);
  }
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(page.locator('#result-card')).toBeVisible();
  await expect(page.locator('#restart')).toBeVisible();
  await expect(page.locator('#fight-continue')).toBeHidden();
  const lossFile = `${difficulty}-bandit-loss-1366x768-ru.jpg`;
  const retryFile = `${difficulty}-bandit-retry-1366x768-ru.jpg`;
  const loss = {
    stage: meta.stage, opponent: meta.character, arena: meta.arena, difficulty, screenshot: lossFile,
    result: 'loss', phase: 'loss', token: tokenBefore,
    endingReason: await arena(page).getAttribute('data-ending-reason'),
    playerHp: Number(await page.locator('#player-health').getAttribute('aria-valuenow')),
    workerHp: Number(await page.locator('#worker-health').getAttribute('aria-valuenow')),
    retryOffered: true, continueHidden: true,
  };
  await shot(page, outDir, `${difficulty}-bandit-loss-1366x768-ru`);
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', meta.stage);
  await expect(body(page)).toHaveAttribute('data-opponent', meta.opponentName);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', meta.character);
  expect(Number(await body(page).getAttribute('data-token')), 'retry launches a fresh fight token').toBe(tokenBefore + 1);
  await waitForFighting(page);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await expect(page.locator('#worker-hp')).toHaveText('90 / 90');
  await shot(page, outDir, `${difficulty}-bandit-retry-1366x768-ru`);
  return {
    loss, retry: {
      stage: meta.stage, opponent: meta.character, arena: meta.arena, screen: 'fight',
      token: Number(await body(page).getAttribute('data-token')),
      playerHp: 200, workerHp: 90, phase: 'fighting', sameChapter: true, screenshot: retryFile,
    },
  };
}

async function runCampaign(page: Page, info: TestInfo, difficulty: 'warmup' | 'street'): Promise<void> {
  test.skip(info.project.name !== 'desktop', 'desktop production Story verification');
  test.setTimeout(600_000);
  const outDir = path.dirname(storyEvidencePath(info, `story-${difficulty}.json`));
  mkdirSync(outDir, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(({ difficulty }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
  }, { difficulty });
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1`);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toBeVisible();
  await expect(page.locator('#continue')).toHaveCount(0);
  await expect(page.locator('#settings')).toBeVisible();
  await expect(page.locator('#versus')).toBeVisible();
  const captures: string[] = [];
  const capture = async (name: string): Promise<void> => {
    const file = `${difficulty}-${name}-1366x768-ru.jpg`;
    await shot(page, outDir, `${difficulty}-${name}-1366x768-ru`);
    captures.push(file);
  };

  const entry: Record<string, unknown> = {
    route: '/mu-boxer/game.html', viewport: '1366x768', locale: 'ru', difficulty,
    menu: { screen: 'menu', continueOffered: false, newGameVisible: true, settingsVisible: true, versusVisible: true },
  };
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'intro');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  entry.introToPrologue = { screen: 'cutscene', stage: 'prologue', load: 'ready' };
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');

  const results: StageResult[] = [];
  const reloads: Array<Record<string, unknown>> = [];
  let lossRetry: Record<string, unknown> | null = null;
  let epilogue: Record<string, unknown> | null = null;
  let completed: Record<string, unknown> | null = null;
  let menuAfter: Record<string, unknown> | null = null;

  for (let index = 0; index < STAGES.length; index++) {
    const meta = STAGES[index]!;
    const shell = await verifyFightShell(page, meta, difficulty);
    const ctx = {
      stage: meta.stage, difficulty, character: meta.character, opponentName: meta.opponentName, arena: meta.arena,
      capture: async (label: string) => {
        if (!KEEP_CAPTURES.has(`${meta.stage}-${label}`)) return;
        await capture(`${meta.stage}-${label}`);
      },
    };
    let stageLossRetry: Record<string, unknown> | null = null;
    if (meta.stage === 'bandit' && difficulty === 'street') {
      stageLossRetry = await idleLossAndRetry(page, outDir, meta, difficulty);
      lossRetry = stageLossRetry;
    }
    const keys = new Keys(page);
    const startedAt = Date.now();
    const result = await meta.play(page, keys, ctx);
    expect(Date.now() - startedAt, `${difficulty} ${meta.stage} finished in bounded time`).toBeLessThan(180_000);
    expect(result.defense, `${difficulty} ${meta.stage}: successful defense recorded`).toBeTruthy();
    const defenseHasContent = Object.keys(result.defense).length > 0;
    expect(defenseHasContent, `${difficulty} ${meta.stage}: defense record is populated`).toBe(true);
    if (result.answer) {
      const landed = result.answer.landedTime ?? result.answer.answer;
      expect(landed, `${difficulty} ${meta.stage}: answer landed`).toBeTruthy();
    }
    expect(result.finish.endingReason, `${difficulty} ${meta.stage}: finished by KO`).toBe('ko');
    expect(result.finish.workerHp, `${difficulty} ${meta.stage}: opponent KO`).toBe(0);
    await expect(arena(page)).toHaveAttribute('data-phase', 'win');
    await expect(body(page)).toHaveAttribute('data-result', 'win');
    await expect(page.locator('#fight-continue')).toBeVisible();
    await expect(page.locator('#restart')).toBeHidden();
    const resultWithShell = { ...result, shell, ...(stageLossRetry ? { lossRetry: stageLossRetry } : {}) } as unknown as StageResult;
    results.push(resultWithShell);
    // Checkpoint advance on Continue.
    await page.locator('#fight-continue').click();
    const next = nextStageOf(meta.stage);
    await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
    await expect(body(page)).toHaveAttribute('data-stage', next);
    await expect(cutscene(page)).toHaveAttribute('data-scene', next);
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    await expect.poll(async () => { await page.clock.runFor(20); return storedCampaign(page); }).toBe(next);
    const transition = {
      from: meta.stage, to: next, screen: 'cutscene', cutscene: next, load: 'ready',
      checkpoint: await storedCampaign(page), result: 'win', continueOffered: true,
    };
    (resultWithShell as Record<string, unknown>).checkpointAdvance = transition;

    if (next === 'epilogue') {
      await shot(page, outDir, `${difficulty}-bandit-story-epilogue-1366x768-ru`);
      captures.push(`${difficulty}-bandit-story-epilogue-1366x768-ru.jpg`);
      epilogue = { screen: 'cutscene', stage: 'epilogue', scene: 'epilogue', load: 'ready', checkpoint: await storedCampaign(page) };
      // Let the epilogue play through its real completion path.
      await page.clock.runFor(duration('epilogue') + 500);
      await expect(body(page)).toHaveAttribute('data-screen', 'completed');
      await expect(page.locator('#title-card')).toBeHidden();
      await expect(page.getByText('КОНЕЦ')).toHaveCount(0);
      await expect(page.locator('#back-to-menu')).toBeVisible();
      const clearedStage = await storedCampaign(page);
      completed = {
        screen: 'completed', stage: null, backToMenuVisible: true,
        saveStage: clearedStage, saveCleared: clearedStage === null,
        titleCardEnded: true,
      };
      expect(clearedStage, 'completed campaign clears the resumable checkpoint').toBeNull();
      await shot(page, outDir, `${difficulty}-completed-1366x768-ru`);
      captures.push(`${difficulty}-completed-1366x768-ru.jpg`);
      await page.locator('#back-to-menu').click();
      await expect(body(page)).toHaveAttribute('data-screen', 'menu');
      await expect(page.locator('#continue')).toHaveCount(0);
      await expect(page.locator('#new-game')).toBeVisible();
      await page.locator('#settings').click();
      await expect(body(page)).toHaveAttribute('data-screen', 'settings');
      await page.locator('#settings-back').click();
      await expect(body(page)).toHaveAttribute('data-screen', 'menu');
      await expect(page.locator('#new-game')).toBeVisible();
      await expect(page.locator('#settings')).toBeFocused();
      menuAfter = { screen: 'menu', continueOffered: false, newGameVisible: true, settingsRoundTrip: true, settingsFocused: true };
      await shot(page, outDir, `${difficulty}-menu-completed-1366x768-ru`);
      captures.push(`${difficulty}-menu-completed-1366x768-ru.jpg`);
      break;
    }

    // Reload before the next fight: the saved chapter resumes from the menu.
    await page.reload();
    await expect(body(page)).toHaveAttribute('data-screen', 'menu');
    await expect(page.locator('#continue')).toBeVisible();
    expect(await storedCampaign(page), 'checkpoint survives reload').toBe(next);
    await page.locator('#continue').click();
    await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
    await expect(body(page)).toHaveAttribute('data-stage', next);
    await expect(cutscene(page)).toHaveAttribute('data-scene', next);
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    reloads.push({
      from: meta.stage, to: next, checkpointBeforeReload: next, menuContinueVisible: true,
      resumedScene: next, load: 'ready', screenAfterResume: 'cutscene',
    });
    await skipIntro(page);
    await expect(body(page)).toHaveAttribute('data-screen', 'fight');
    await expect(body(page)).toHaveAttribute('data-stage', next);
  }

  expect(results.length, `${difficulty}: all seven real Story fights recorded`).toBe(7);
  expect(reloads.length, `${difficulty}: every non-final transition resumed from the menu`).toBe(6);
  expect(epilogue, `${difficulty}: reached the epilogue`).toBeTruthy();
  expect(completed, `${difficulty}: reached the completed screen`).toBeTruthy();
  expect(menuAfter, `${difficulty}: returned to a usable menu`).toBeTruthy();
  expect(errors, `${difficulty}: no page errors`).toEqual([]);
  const record = {
    issue: 1117, goal: 'Verify counterplay across the complete MVP Story campaign',
    route: '/mu-boxer/game.html', entry, difficulty, viewport: { width: 1366, height: 768 }, locale: 'ru',
    renderScale: 1,
    stages: results, lossRetry, reloads, epilogue, completed, menuAfter, captures, errors,
  };
  writeFileSync(storyEvidencePath(info, `story-${difficulty}.json`), `${JSON.stringify(record, null, 2)}\n`);
}

test('MVP Story campaign verification — Warmup', async ({ page }, info) => {
  await runCampaign(page, info, 'warmup');
});

test('MVP Story campaign verification — Street', async ({ page }, info) => {
  await runCampaign(page, info, 'street');
});
