import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { stageById } from '../src/game/route.ts';
import { harness } from '../browser-harness.ts';

const scene = (id: string) => scenes.find((item) => item.id === id)!;
const duration = (id: string) => scene(id).duration;
const startOf = (id: string, cueId: string) => scene(id).cues.find((item) => item.id === cueId)!.start;
/** Page tests hit the built preview. */
const origin = harness.previewBase;
const gameUrl = (hash = '') => `${origin}/game.html${hash}`;
const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const num = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));

type AudioWindow = Window & { audioContexts: AudioContext[] };
async function trackAudio(page: Page) {
  await page.addInitScript(() => {
    const browser = window as unknown as AudioWindow;
    browser.audioContexts = [];
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor() {
        super();
        browser.audioContexts.push(this);
      }
    };
  });
}
const audioStates = (page: Page) =>
  page.evaluate(() => (window as unknown as AudioWindow).audioContexts.map((context) => context.state));

/** Holds the first matching response until released; later matches pass through. */
async function holdFirstRoute(page: Page, pattern: string): Promise<{ started: Promise<void>; release: () => void }> {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const hit = new Promise<void>(resolve => { started = resolve; });
  let first = true;
  await page.route(pattern, async route => {
    if (!first) { await route.continue().catch(() => undefined); return; }
    first = false;
    started();
    await gate;
    await route.continue().catch(() => undefined);
  });
  return { started: hit, release };
}

async function openGame(page: Page, hash = ''): Promise<void> {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl(hash));
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
}

/** Starts a new run from the menu and plays both opening scenes up to the real fight. */
async function reachFight(page: Page, fightArtError = false): Promise<void> {
  await openGame(page);
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toBeVisible();
  if (fightArtError) {
    await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
    return;
  }
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** Walks the real fight to a win: closes in and keeps the heavy hand working. */
async function winFight(page: Page): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if ((await arena(page).getAttribute('data-phase')) !== 'fighting') break;
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    await page.keyboard.up('a'); await page.keyboard.up('d'); await page.keyboard.up('k');
    if (Math.abs(px - wx) > 215) await page.keyboard.down(wx > px ? 'd' : 'a');
    else await page.keyboard.down('k');
    await page.clock.runFor(180);
  }
  await page.keyboard.up('a'); await page.keyboard.up('d'); await page.keyboard.up('k');
}

/** Lets the idle Boxer lose the real fight. */
async function loseFight(page: Page): Promise<void> {
  for (let i = 0; i < 12 && (await arena(page).getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
}

/** Plays one chapter out and expects the shell to land on `screen`, `stage`. */
async function playStage(page: Page, stage: string, next: { screen: string; stage?: string }): Promise<void> {
  await expect(cutscene(page)).toHaveAttribute('data-scene', stage);
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration(stage) + 500);
  await expect(body(page)).toHaveAttribute('data-screen', next.screen);
  if (next.stage) await expect(body(page)).toHaveAttribute('data-stage', next.stage);
}

/** The corner fullscreen icon stays reachable without covering the screen action. */
async function expectQuickCornerClear(page: Page, selector: string): Promise<void> {
  const quick = await page.locator('#game-fullscreen').boundingBox();
  expect(quick).not.toBeNull();
  expect(quick!.width).toBeGreaterThanOrEqual(44);
  expect(quick!.height).toBeGreaterThanOrEqual(44);
  const target = await page.locator(selector).boundingBox();
  expect(target).not.toBeNull();
  const overlapX = Math.min(quick!.x + quick!.width, target!.x + target!.width) - Math.max(quick!.x, target!.x);
  const overlapY = Math.min(quick!.y + quick!.height, target!.y + target!.height) - Math.max(quick!.y, target!.y);
  expect(overlapX > 1 && overlapY > 1, `${selector} must not overlap the fullscreen control`).toBe(false);
}

test('a full run: menu, backstory, a new game, story scenes, the real fight, six stubs and the finale', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop full run');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // The stand's `#scene=` link does not steer the game: every load opens the menu.
  await openGame(page, '#scene=worker&t=0');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#game-scene')).toHaveCount(0);
  await expect(page.locator('#new-game')).toHaveText('Начать игру');
  await expect(page.locator('#backstory')).toHaveText('Предыстория');
  await expect(page.locator('#game-sound')).toHaveCount(0);
  await expect(page.locator('#game-fullscreen')).toBeVisible();
  await page.locator('.game-menu').screenshot({ path: info.outputPath('menu.png') });

  // «Предыстория» replays the intro and returns to the menu with its item selected.
  await page.locator('#backstory').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'backstory');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'intro');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await expect(cutscene(page)).toHaveAttribute('data-playing', 'true');
  await page.locator('#skip-intro').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#backstory')).toBeFocused();

  // A new game plays the same intro first, and skipping it opens the prologue, not the menu.
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'intro');
  await page.locator('#skip-intro').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'prologue');
  await expect(page.locator('#menu')).toHaveCount(0);
  await playStage(page, 'prologue', { screen: 'cutscene', stage: 'worker' });
  await playStage(page, 'worker', { screen: 'fight', stage: 'worker' });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('fight.png') });

  // The game host builds the same shell without page chrome or the DEV editor.
  const mounted = page.locator('.game-fight .fight-page');
  await expect(mounted.locator('#guide-card')).toHaveCount(1);
  await expect(mounted.locator('#result-card')).toHaveCount(1);
  await expect(mounted.locator('#training-panel')).toHaveCount(0);
  await expect(mounted.locator('.instructions')).toHaveCount(0);
  expect(await page.evaluate(() => {
    const ids = [...document.querySelectorAll('.game-fight [id]')].map(node => node.id);
    return ids.filter((id, index) => ids.indexOf(id) !== index);
  })).toEqual([]);

  await winFight(page);
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await expect(page.locator('#restart')).toBeHidden();

  // A double press of «Продолжить» must not skip a chapter: precinct starts exactly once.
  const token = Number(await body(page).getAttribute('data-token'));
  await page.locator('#fight-continue').dblclick();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');

  for (const stage of ['precinct', 'animator', 'slider', 'service', 'queue', 'bandit'] as const) {
    await expect(body(page)).toHaveAttribute('data-stage', stage);
    const encounter = stageById(stage).encounter!;
    await expect(page.locator('#stub')).toHaveCount(0);
    await playStage(page, stage, { screen: 'stub', stage });
    await expect(page.locator('#stub-opponent')).toHaveText(encounter.opponent);
    await expect(page.locator('#stub-text')).toHaveText(encounter.message!);
    await expect(page.locator('#stub-continue')).toHaveText('Продолжить историю');
    await expectQuickCornerClear(page, '#stub-continue');
    await expectQuickCornerClear(page, '#stub-text');
    if (stage === 'precinct') await page.locator('#stub').screenshot({ path: info.outputPath('stub.png') });
    await page.locator('#stub-continue').click();
  }

  await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(startOf('epilogue', 'end') + 600);
  await expect(page.locator('#title-card')).toBeVisible();
  await expect(page.locator('#title-card-title')).toHaveText('КОНЕЦ');
  await page.clock.runFor(duration('epilogue') - startOf('epilogue', 'end'));
  await expect(body(page)).toHaveAttribute('data-screen', 'completed');
  await expectQuickCornerClear(page, '#back-to-menu');
  await expect(page.getByText('КОНЕЦ')).toHaveCount(0);
  await page.clock.runFor(5000);
  await expect(body(page)).toHaveAttribute('data-screen', 'completed');
  await page.locator('#completed').screenshot({ path: info.outputPath('completed.png') });

  await page.locator('#back-to-menu').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  expect(Number(await body(page).getAttribute('data-token'))).toBeGreaterThan(token);
  expect(errors).toEqual([]);
});

test('a loss offers a clean retry without the cutscene and a way back to the menu; blur pauses the fight', async ({ page }) => {
  test.setTimeout(120_000);
  await reachFight(page);

  await page.keyboard.down('d');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(body(page)).toHaveAttribute('data-paused', 'true');
  await page.keyboard.up('d');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  const x = await num(page, 'player-x');
  await page.clock.runFor(200);
  expect(await num(page, 'player-x')).toBe(x);

  await loseFight(page);
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  await expect(page.locator('#restart')).toBeVisible();
  await expect(page.locator('#fight-continue')).toBeHidden();
  await expect(page.locator('#fight-quit')).toBeVisible();

  const token = Number(await body(page).getAttribute('data-token'));
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(token + 1);
  await expect(page.locator('#game-scene')).toHaveCount(0);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');

  await loseFight(page);
  await page.locator('#fight-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(arena(page)).toHaveCount(0);
});

test('a fight that finishes loading blurred stays paused through the flow until an explicit resume', async ({ page }) => {
  test.setTimeout(120_000);
  const held = await holdFirstRoute(page, '**/art/fight/manifest.json');
  await openGame(page);
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await held.started;

  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  held.release();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(body(page)).toHaveAttribute('data-load', 'ready');
  await expect(body(page)).toHaveAttribute('data-paused', 'true');
  await expect(page.locator('#timer')).toHaveText('90');
  expect(await num(page, 'time')).toBe(0);

  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  expect(await num(page, 'time')).toBe(0);

  // Focus return alone never starts the countdown; the player resumes explicitly.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.runFor(1000);
  await expect(body(page)).toHaveAttribute('data-paused', 'true');
  await page.locator('#resume').click();
  await expect(body(page)).toHaveAttribute('data-paused', 'false');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await num(page, 'time')).toBeGreaterThan(0);
});

test('the backstory from the menu ends in the menu, naturally and by skipping; a reload opens the menu', async ({ page }) => {
  test.setTimeout(60_000);
  await openGame(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  await page.locator('#backstory').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'backstory');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'intro');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await expect(cutscene(page)).toHaveAttribute('data-playing', 'true');
  await page.clock.runFor(duration('intro') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(cutscene(page)).toHaveCount(0);
  await expect(page.locator('#backstory')).toBeFocused();

  await page.locator('#backstory').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await page.locator('#skip-intro').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#backstory')).toBeFocused();

  await page.reload();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(cutscene(page)).toHaveCount(0);
});

test('the shared sound setting from Settings reaches the real fight muted', async ({ page }) => {
  test.setTimeout(120_000);
  await trackAudio(page);
  await openGame(page);
  await page.locator('#settings').click();
  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#settings-back').click();
  await expect(page.locator('#game-sound')).toHaveCount(0);
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(await audioStates(page)).toEqual([]);
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await audioStates(page)).toEqual([]);

  // Pausing keeps the muted fight silent; the removed quick panel left no sound control here.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#game-sound')).toHaveCount(0);
  expect(await audioStates(page)).toEqual([]);
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
});

test('a missing fight art shows the shell recovery; retry brings the fight back and the menu stays reachable', async ({ page }) => {
  test.setTimeout(120_000);
  await page.route('**/art/fight/boxer-0.webp', (route) => route.abort());
  await reachFight(page, true);
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(body(page)).toHaveAttribute('data-load', 'error');
  await expect(body(page)).toHaveAttribute('data-result', '');
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#quit')).toBeVisible();
  await page.unroute('**/art/fight/boxer-0.webp');

  const token = Number(await body(page).getAttribute('data-token'));
  await page.locator('#retry').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(token + 1);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.getByRole('alert')).toHaveCount(0);

  await loseFight(page);
  await page.locator('#fight-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(arena(page)).toHaveCount(0);
});

test('narrow screens keep the shell readable from menu to story scene', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'narrow layout');
  test.setTimeout(60_000);
  await openGame(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#game-scene').screenshot({ path: info.outputPath('mobile-prologue.png') });
  await page.clock.runFor(1000);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
