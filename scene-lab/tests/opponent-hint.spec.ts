import { pinRoundSeed } from './round-seed.ts';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';
import { hud as hudEn } from '../src/i18n/resources.en.ts';
import { hud as hudRu } from '../src/i18n/resources.ts';

/**
 * #936 cross-opponent presentation regression: the live caption and the defeat
 * card follow the registered opponent, the observed move and its resolved
 * phase. The Worker keeps its authored shovel cues; the Animator and the
 * Officer resolve a neutral phase cue or an empty caption, and a loss card
 * never shows the Worker's line for them. Every assertion is tied to the
 * observed `data-worker-action` / `data-worker-cel` state while the player uses
 * ordinary keyboard input.
 */
const game = `${harness.previewBase}/game.html?renderScale=0.25`;
const arena = (page: Page) => page.locator('#arena');
const hint = (page: Page) => page.locator('#fight-hint');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

const catalogs = { ru: hudRu, en: hudEn } as const;
type Locale = keyof typeof catalogs;

/** Every authored Worker cue of a locale: no other opponent may ever show one. */
const workerCopy = (locale: Locale): string[] => Object.entries(catalogs[locale].hints)
  .filter(([key]) => key !== 'neutralRecover' && key !== 'releaseBlock').map(([, line]) => line);

async function openStoryFight(page: Page, stage: 'animator' | 'precinct' | 'worker' | 'bandit' | 'slider', locale: Locale, pinOpening = false, difficulty: 'street' | 'warmup' = 'street'): Promise<void> {
  await page.addInitScript(({ locale, difficulty }) => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty, soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })), { locale, difficulty });
  if (pinOpening) {
    // The weighted offensive decision draws its per-round seed at the round
    // boundary (#931): the documented brick-first seed makes the Animator open
    // with the brick and follow with the claw pounce.
    await page.addInitScript(() => {
      const real = Math.random.bind(Math);
      let roundCalls = 0;
      Math.random = () => {
        if ((new Error().stack ?? '').includes('roundSeed')) {
          roundCalls += 1;
          if (roundCalls === 2) return 7 / 4294967296;
        }
        return real();
      };
    });
  }
  await page.addInitScript(({ stage }) => localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage })), { stage });
  await page.clock.install({ time: new Date('2026-12-18T09:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-12-18T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', stage);
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(scenes.find(scene => scene.id === stage)!.duration + 500);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('body')).toHaveAttribute('data-stage', stage);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  for (let i = 0; i < 400 && await attr(page, 'phase') !== 'fighting'; i++) await page.clock.runFor(10);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

for (const lowBlock of [false, true]) {
  test(`Story slide: ${lowBlock ? 'one actionable cue and a clean jab after guard' : 'no invitation during knockdown or getup'}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'keyboard route');
    test.setTimeout(90_000);
    await pinRoundSeed(page);
    await openStoryFight(page, 'slider', 'en');
    if (lowBlock) {
      await page.keyboard.down('KeyS');
      await page.keyboard.down('KeyL');
    }
    for (let i = 0; i < 140 && !await attr(page, 'player-reaction'); i++) await page.clock.runFor(16);
    await expect(arena(page)).toHaveAttribute('data-worker-action', 'sliderKneeSlide');
    await expect(arena(page)).toHaveAttribute('data-player-reaction', lowBlock ? 'guard' : 'down');
    const cues: number[] = [];
    let jab = false;
    for (let t = 0; t < 1152; t += 16) {
      const sample = await arena(page).evaluate(node => {
        const { playerReaction, playerGetup, playerAction, playerBlock } = node.dataset;
        return { playerReaction, playerGetup, playerAction, playerBlock, text: document.getElementById('fight-hint')!.textContent };
      });
      if (sample.text) {
        expect(sample.text).toBe(hudEn.hints.releaseBlock);
        expect(sample.playerReaction || sample.playerGetup || sample.playerAction).toBe('');
        expect(sample.playerBlock).toBe('low');
        cues.push(t);
      }
      jab ||= sample.playerAction === 'jab';
      // Anchor input to contact, independently of any caption.
      if (t === (lowBlock ? 320 : 352)) {
        if (lowBlock) {
          await page.keyboard.up('KeyL');
          await page.keyboard.up('KeyS');
        }
        await page.keyboard.press('KeyJ');
      }
      await page.clock.runFor(16);
    }
    if (lowBlock) {
      expect(cues.length).toBeGreaterThanOrEqual(8);
      expect(cues.at(-1)).toBe(320);
      expect(cues).toEqual(cues.map((_, i) => cues[0] + i * 16));
    } else expect(cues).toEqual([]);
    expect(jab).toBe(lowBlock);
    expect(await hp(page, 'worker')).toBe(lowBlock ? 171 : 180);
    expect(await hp(page, 'player')).toBe(lowBlock ? 200 : 180);
  });
}

test('Story shows a completed jab miss on touch until the next real command', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 568, height: 320 });
  await openStoryFight(page, 'worker', 'ru');
  const label = page.locator('#player-technique');
  await page.locator('.touch-controls [data-input=light]').tap();
  await page.clock.runFor(272);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  await expect(label).toHaveText(hudRu.technique.template.replace('{{name}}', hudRu.moves.jab));
  await page.clock.runFor(240);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await expect(label).toHaveText(hudRu.technique.miss);
  await expect(label).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(32);
  await expect(label).toBeInViewport({ ratio: 1 });
  await page.locator('.touch-controls [data-input=heavy]').tap();
  await page.clock.runFor(32);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'heavy');
  await expect(label).toContainText(hudRu.technique.heavyLeft);
  await expect(label).not.toContainText(hudRu.technique.miss);
});

interface Seen { action: string; cel: string; hint: string; bricks: string; shots: string; time: number }

/**
 * Advances the fight in 10 ms slices and records the visible caption with the
 * move and phase it belongs to. `guard` holds the real block key while the
 * loop runs; `until` decides when the loop stops.
 */
async function observe(
  page: Page,
  limit: number,
  until: (seen: Seen) => boolean,
  options: { guard?: boolean; onSample?: (seen: Seen) => Promise<void> } = {},
): Promise<Seen[]> {
  const seen: Seen[] = [];
  if (options.guard) await page.keyboard.down('KeyL');
  for (let elapsed = 0; elapsed < limit; elapsed += 10) {
    await page.clock.runFor(10);
    const sample: Seen = {
      action: await attr(page, 'worker-action'),
      cel: await attr(page, 'worker-cel'),
      hint: (await hint(page).textContent()) ?? '',
      bricks: await attr(page, 'bricks'),
      shots: await attr(page, 'shots'),
      time: await num(page, 'worker-action-time'),
    };
    seen.push(sample);
    await options.onSample?.(sample);
    if (until(sample)) break;
  }
  if (options.guard) await page.keyboard.up('KeyL');
  return seen;
}

function shot(page: Page, info: TestInfo, name: string): Promise<Buffer> {
  return page.locator('.arena-shell').screenshot({ path: info.outputPath(name) });
}

test('Story Animator: the brick release and the claw pounce recovery captions follow the observed move and phase', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route with real keyboard input');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  for (const locale of ['ru', 'en'] as const) {
    const copy = catalogs[locale];
    await openStoryFight(page, 'animator', locale, true);
    await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
    await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');

    // The brick release: the CPU throws from the spawn range into a facing guard.
    await page.keyboard.down('KeyL');
    let released = false;
    const brickRun = await observe(page, 4000, sample => sample.action === 'animatorBrickPocket' && sample.cel === 'active',
      { onSample: async sample => {
        if (!released && sample.action === 'animatorBrickPocket' && sample.cel === 'active') {
          released = true;
          await shot(page, info, `animator-brick-release-${locale}.png`);
        }
      } });
    const release = brickRun.find(sample => sample.action === 'animatorBrickPocket' && sample.cel === 'active');
    expect(release, `${locale}: the Story CPU releases the brick`).toBeTruthy();
    expect(release!.hint, `${locale}: the brick release claims nothing`).toBe('');
    const windup = brickRun.filter(sample => sample.action === 'animatorBrickPocket' && sample.cel === 'windup');
    expect(windup.length, `${locale}: the brick windup is observed`).toBeGreaterThan(0);
    for (const sample of windup) expect(sample.hint, `${locale}: the brick windup claims nothing`).toBe('');
    const flight = brickRun.find(sample => sample.bricks === '1');
    expect(flight, `${locale}: the brick flies independently`).toBeTruthy();

    // The guard answers the arrival: the block key is still held, no health is lost.
    const blocked = await observe(page, 3000, sample => sample.bricks === '0' && sample.action === '');
    expect(await hp(page, 'player'), `${locale}: the facing guard absorbs the brick`).toBe(200);

    // The claw pounce: its recovery is the only caption the Animator earns.
    const pounce = await observe(page, 6000, sample => sample.action === 'animatorClawPounce' && sample.cel === 'recovery',
      { onSample: async sample => {
        if (sample.action === 'animatorClawPounce' && sample.cel === 'recovery') {
          await shot(page, info, `animator-pounce-recovery-${locale}.png`);
        }
      } });
    const recovery = pounce.find(sample => sample.action === 'animatorClawPounce' && sample.cel === 'recovery');
    expect(recovery, `${locale}: the claw pounce reaches its recovery`).toBeTruthy();
    expect(recovery!.hint, `${locale}: the held guard needs a release before the reply`).toBe(copy.hints.releaseBlock);
    for (const sample of pounce.filter(entry => entry.action === 'animatorClawPounce' && (entry.cel === 'windup' || entry.cel === 'active'))) {
      expect(sample.hint, `${locale}: the pounce windup and flight claim nothing`).toBe('');
    }
    expect(await hp(page, 'player'), `${locale}: the held guard absorbs the pounce too`).toBe(200);

    // Counterplay still works: the blocked pounce leaves the low Animator in
    // recovery, and the real crouch-kick chord (↓ + leadKick) lands on it.
    const before = await hp(page, 'worker');
    await page.keyboard.up('KeyL');
    await page.keyboard.down('KeyS');
    await page.clock.runFor(20);
    await page.keyboard.down('KeyN');
    await page.clock.runFor(20);
    await page.keyboard.up('KeyN');
    await page.keyboard.up('KeyS');
    expect(await attr(page, 'player-action'), `${locale}: the real chord starts the crouch kick`).toBe('crouchKick');
    let answered = false;
    for (let i = 0; i < 60 && !answered; i++) {
      await page.clock.runFor(10);
      answered = await hp(page, 'worker') < before;
    }
    expect(answered, `${locale}: the crouch kick lands on the recovering Animator`).toBe(true);

    // Nothing observed in this fight ever showed Worker copy.
    for (const sample of [...brickRun, ...blocked, ...pounce]) {
      expect(workerCopy(locale), `${locale}: ${sample.action}/${sample.cel}`).not.toContain(sample.hint);
    }
    expect(await hint(page).textContent(), `${locale}: the caption never shows Worker copy`).not.toBe(copy.hints.recover);
  }
  expect(errors).toEqual([]);
});

test('Story Precinct: the Officer aimed shot shows no Worker copy, and the Worker fight keeps its cues', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await openStoryFight(page, 'precinct', 'ru');
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  const officer = await observe(page, 12_000, sample => sample.action === 'shot' && sample.cel === 'recovery', {
    guard: true,
    onSample: async sample => {
      if (sample.action === 'shot' && sample.cel === 'windup' && sample.time > 0.02) {
        await shot(page, info, 'officer-aimed-shot-ru.png');
      }
    },
  });
  const aimed = officer.filter(sample => sample.action === 'shot' && (sample.cel === 'windup' || sample.cel === 'active'));
  expect(aimed.length, 'the Story Officer aims and fires').toBeGreaterThan(0);
  for (const sample of aimed) expect(sample.hint, `officer shot ${sample.cel}`).toBe('');
  const fired = officer.find(sample => sample.shots === '1');
  expect(fired, 'the aimed shot releases a bullet').toBeTruthy();
  const officerRecovery = officer.find(sample => sample.action === 'shot' && sample.cel === 'recovery');
  expect(officerRecovery?.hint, 'the end of an aimed shot is not a close opening').toBe('');
  for (const sample of officer) expect(workerCopy('ru'), `officer ${sample.action}/${sample.cel}`).not.toContain(sample.hint);

  // The opening clod recovers at range. Only the blocked spin gives a close response.
  await pinRoundSeed(page, 2);
  await openStoryFight(page, 'worker', 'ru');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  const worker = await observe(page, 12_000, sample => sample.action === 'spin' && sample.cel === 'recovery', { guard: true });
  expect(worker.find(sample => sample.action === 'dirtFlick' && sample.cel === 'recovery')?.hint).toBe('');
  const strike = worker.find(sample => sample.action === 'spin' && (sample.cel === 'windup' || sample.cel === 'active'));
  expect(strike, 'the Worker attacks').toBeTruthy();
  expect(strike!.hint, 'the Worker keeps its authored cue').not.toBe('');
  expect(workerCopy('ru')).toContain(strike!.hint);
  const workerRecovery = worker.find(sample => sample.action === 'spin' && sample.cel === 'recovery');
  expect(workerRecovery?.hint, 'a successful guard leaves a real response').toBe(hudRu.hints.releaseBlock);
  await page.clock.runFor(40);
  await expect(hint(page)).toHaveText(hudRu.hints.recover);
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  await expect(hint(page)).toHaveText('');
  expect(await hp(page, 'worker')).toBeLessThan(240);
  expect(errors).toEqual([]);
});

test('Story defeat cards: the Animator card drops the Worker line, the Worker card keeps it, and Retry reopens the chapter', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  for (const locale of ['ru', 'en'] as const) {
    const copy = catalogs[locale];
    await openStoryFight(page, 'animator', locale);
    // Ordinary controls, no input at all: the Animator wins the round.
    for (let i = 0; i < 240 && await attr(page, 'phase') !== 'loss'; i++) await page.clock.runFor(500);
    await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
    await expect(page.locator('#result-card')).toBeVisible();
    const card = (await page.locator('#result-copy').textContent()) ?? '';
    expect(card).toBe(copy.result.animatorTip);
    await expect(page.locator('#result-stats b').last()).toHaveText(locale === 'ru' ? /^\d+ с$/ : /^\d+s$/);
    expect(card, `${locale}: no Worker line on the Animator card`).not.toBe(copy.result.copyLoss);
    await shot(page, info, `animator-defeat-card-${locale}.png`);

    // Retry reopens the same chapter with fresh fight state.
    await page.locator('#restart').click();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
    await expect(page.locator('body')).toHaveAttribute('data-stage', 'animator');
    await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
    await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
    await expect(page.locator('#result-card')).toBeHidden();
    for (let i = 0; i < 400 && await attr(page, 'phase') !== 'fighting'; i++) await page.clock.runFor(10);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  }

  // The Worker keeps its authored defeat line through the same card.
  await openStoryFight(page, 'worker', 'ru');
  for (let i = 0; i < 240 && await attr(page, 'phase') !== 'loss'; i++) await page.clock.runFor(500);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(page.locator('#result-copy')).toHaveText(hudRu.result.copyLoss);
  await shot(page, info, 'worker-defeat-card-ru.png');
  expect(errors).toEqual([]);
});

for (const difficulty of ['street', 'warmup'] as const) {
  for (const locale of ['ru', 'en'] as const) {
    test(`Bandit defeat on mobile shows the ${difficulty} advice and a reachable retry in ${locale}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'mobile', 'touch result card');
      test.setTimeout(180_000);
      await openStoryFight(page, 'bandit', locale, false, difficulty);
      await expect(arena(page)).toHaveAttribute('data-difficulty', difficulty);
      for (let i = 0; i < 100 && await attr(page, 'phase') !== 'loss'; i++) await page.clock.runFor(1000);
      await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
      const copy = catalogs[locale].result;
      const tip = page.locator('#result-copy'), retry = page.locator('#restart');
      await expect(tip).toHaveText(difficulty === 'street' ? copy.banditStreetTip : copy.banditTip);
      for (const [width, height] of [[320, 568], [568, 320]] as const) {
        await page.setViewportSize({ width, height });
        await page.clock.runFor(80);
        await expect(tip).toBeInViewport({ ratio: 1 });
        await expect(retry).toBeInViewport({ ratio: 1 });
        expect(await tip.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
        await page.screenshot({ path: info.outputPath(`tip-${difficulty}-${locale}-${width}.png`) });
      }
      await retry.tap();
      await expect(page.locator('#result-card')).toBeHidden();
      await page.clock.runFor(1800);
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
      await expect(page.locator('#player-hp')).toHaveText('200 / 200');
      await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
    });
  }
}
