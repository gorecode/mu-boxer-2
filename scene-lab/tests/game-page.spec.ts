import { skipIntro } from './cutscene-input.ts';
import { installPad, press, selectPad, winAngelikaFight, winAnimatorFight, winGrandmaFight, winPassiveWithKeys, winSliderFight, winWithPad, type PadWindow } from './gamepad-helpers.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';

const scene = (id: string) => scenes.find((item) => item.id === id)!;
const duration = (id: string) => scene(id).duration;
const startOf = (id: string, cueId: string) => scene(id).cues.find((item) => item.id === cueId)!.start;
/** Page tests hit the built preview. */
const origin = harness.previewBase;
interface GameRoute { hash?: string; renderScale?: number; difficulty?: 'warmup' | 'street' }
const gameUrl = ({ hash = '', renderScale }: GameRoute = {}) => {
  const query = renderScale === undefined ? '' : `?renderScale=${renderScale}`;
  return `${origin}/game.html${query}${hash}`;
};
const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const num = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));

interface Raster { width: number; height: number; cssWidth: number; cssHeight: number; scale: string }
const raster = (page: Page): Promise<Raster> => page.evaluate(() => {
  const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
  return {
    width: canvas.width,
    height: canvas.height,
    cssWidth: canvas.clientWidth,
    cssHeight: canvas.clientHeight,
    scale: canvas.dataset.renderScale ?? '',
  };
});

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

async function openGame(page: Page, route: GameRoute = {}): Promise<void> {
  if (route.difficulty) {
    await page.addInitScript(difficulty => localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, difficulty })), route.difficulty);
  }
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl(route));
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
}

interface FightRoute extends GameRoute {
  fightArtError?: boolean;
  /** Logical fight checks skip the opening scenes through the public hold gesture. */
  skipScenes?: boolean;
}

/** Starts a new run from the menu and plays the opening scenes up to the real fight. */
async function reachFight(page: Page, route: FightRoute = {}): Promise<void> {
  await openGame(page, route);
  await page.locator('#new-game').click();
  // A saved chapter from an earlier run asks once before New Game replaces it.
  if (await page.locator('#confirm-new-game').count()) await page.locator('#confirm-new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  if (route.skipScenes) {
    await skipIntro(page);
    await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    await skipIntro(page);
  } else {
    await page.clock.runFor(duration('prologue') + 500);
    await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    await page.clock.runFor(duration('worker') + 500);
  }
  await expect(arena(page)).toBeVisible();
  if (route.fightArtError) {
    await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
    return;
  }
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** The route, not the input device, is the contract here: the pad win survives
    every clock phase the hold-based intro skip can hand to the fight. */
async function winFight(page: Page): Promise<void> {
  await winWithPad(page);
}

/**
 * The spent close Officer answers with his standing melee (#695), so the padded
 * guard-and-chip route no longer outlasts him. The story fight after the
 * magazine is driven with the keyboard exchange that keeps pressure and jabs:
 * the route contract below still uses the pad for the first fight and every
 * stage action.
 */
/**
 * The spaced shepherd (#825) is a live threat on its own cadence, so the jab
 * pressure runs in the clear windows between the dog and the spent gun: while
 * `data-worker-dog` is live a held facing guard turns its bite into a harmless
 * snap, and the walk-and-jab exchange resumes once the dog has left.
 */
async function winOfficerFight(page: Page): Promise<void> {
  await page.locator('#arena').focus();
  let guarded = true;
  await page.keyboard.down('KeyL');
  for (let i = 0; i < 400; i++) {
    if ((await arena(page).getAttribute('data-phase')) !== 'fighting') break;
    const dog = (await arena(page).getAttribute('data-worker-dog')) ?? '';
    const needGuard = dog !== '';
    if (needGuard !== guarded) {
      guarded = needGuard;
      if (guarded) await page.keyboard.down('KeyL');
      else await page.keyboard.up('KeyL');
    }
    if (guarded) { await page.clock.runFor(60); continue; }
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    const key = wx >= px ? 'KeyD' : 'KeyA';
    await page.keyboard.up(key === 'KeyD' ? 'KeyA' : 'KeyD');
    await page.keyboard.down(key);
    await page.clock.runFor(120);
    await page.keyboard.press('KeyJ');
    await page.clock.runFor(220);
  }
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
  await page.clock.runFor(3000);
}

/**
 * The campaign CPU opens inside his shot band (#521): the pad Boxer parks in a
 * held guard and burns the six-cartridge magazine through blocked shots. Each
 * covered shot spends guard without costing HP. The spent close
 * Officer then answers with his standing kit (#695) and the pad win applies.
 */
/**
 * The campaign CPU opens inside his shot band (#521): the pad Boxer burns the
 * six-cartridge magazine through blocked chips, and each covered shot breaks the
 * guard outright for zero HP (#642). The spaced shepherd (#825) makes a passive
 * camp a losing one — the CPU closes during his own dog phases and punishes a
 * broken guard — so the pad Boxer plays the designed counter: jab bursts from
 * inside his own reach keep the CPU staggered, and a held facing guard is
 * handed back at paced intervals so the ready gun still opens and releases.
 */
async function drainOfficerMagazineByPad(page: Page): Promise<void> {
  let guarded = true;
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(4, true));
  let ammo = Number(await arena(page).getAttribute('data-worker-ammo'));
  let pauseAt = 0;
  let windowAmmo = ammo;
  for (let i = 0; i < 1600 && ammo > 0; i++) {
    if ((await arena(page).getAttribute('data-phase')) !== 'fighting') break;
    const t = await num(page, 'time');
    const dog = (await arena(page).getAttribute('data-worker-dog')) ?? '';
    const action = (await arena(page).getAttribute('data-worker-action')) ?? '';
    const wantGuard = dog !== '' || action !== '' || (t >= pauseAt && windowAmmo === ammo);
    const holdFire = Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim()) <= 120;
    if (wantGuard !== guarded) {
      guarded = wantGuard;
      await page.evaluate(([on]) => (window as unknown as PadWindow).__pad.setButton(4, on as boolean), [guarded]);
      if (guarded) windowAmmo = ammo;
    }
    if (guarded || holdFire) {
      if (!guarded) {
        // The jab pressure is held back once the story CPU runs low: he stays
        // alive to spend the rest of the magazine at the guarded pad Boxer.
        await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(4, true));
        await page.clock.runFor(40);
        continue;
      }
      if (windowAmmo !== ammo) pauseAt = t + 1.2;
      else if (action === '' && t >= pauseAt + 1.4) pauseAt = t + 1.2;
      await page.clock.runFor(40);
    } else {
      const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
      await page.evaluate(([left, right]) => {
        const pad = (window as unknown as PadWindow).__pad;
        pad.setButton(14, (left as number) < 0);
        pad.setButton(15, (right as number) > 0);
      }, [wx < px ? 1 : 0, wx > px ? 1 : 0]);
      await page.clock.runFor(30);
      await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
      await page.clock.runFor(150);
      await page.evaluate(() => {
        const pad = (window as unknown as PadWindow).__pad;
        pad.setButton(0, false);
        pad.setButton(14, false);
        pad.setButton(15, false);
      });
    }
    ammo = Number(await arena(page).getAttribute('data-worker-ammo'));
  }
  await page.evaluate(() => {
    const pad = (window as unknown as PadWindow).__pad;
    for (const index of [0, 4, 14, 15]) pad.setButton(index, false);
  });
  await expect(arena(page)).toHaveAttribute('data-worker-ammo', '0');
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

async function expectInsideViewport(page: Page, selector: string): Promise<void> {
  const viewport = page.viewportSize()!;
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} has a box`).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
}

/** A visible box is not enough: the control must be the hit target at its own centre. */
async function expectReachable(page: Page, selector: string): Promise<void> {
  const reachable = await page.locator(selector).evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return element.contains(hit);
  });
  expect(reachable, `${selector} is the hit target at its centre`).toBe(true);
}

test('a full run: menu, backstory, a new game, seven fights in order, the real Animator, Slider, Angelika and Grandma wins, one temporary dummy win and the finale', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop full run');
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await installPad(page);

  // The stand's `#scene=` link does not steer the game: every load opens the menu.
  await openGame(page, { hash: '#scene=worker&t=0', difficulty: 'warmup', renderScale: 0.25 });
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
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#backstory')).toBeFocused();

  // A new game plays the same intro first, and skipping it opens the prologue, not the menu.
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'intro');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'prologue');
  await expect(page.locator('#menu')).toHaveCount(0);
  await playStage(page, 'prologue', { screen: 'cutscene', stage: 'worker' });
  await playStage(page, 'worker', { screen: 'fight', stage: 'worker' });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await raster(page)).toMatchObject({ width: 400, height: 225, scale: '0.25' });
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  await expect(page.locator('.worker-hud strong')).toHaveText('РАБОЧИЙ');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Рабочий');
  await expect(body(page)).toHaveAttribute('data-opponent', 'Рабочий');
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  expect(await page.evaluate(() => {
    const ids = [...document.querySelectorAll('.game-fight [id]')].map(node => node.id);
    return ids.filter((id, index) => ids.indexOf(id) !== index);
  })).toEqual([]);
  const fightStages: string[] = ['worker'];
  const passiveOpponents: string[] = [];
  const temporaryArenas: string[] = [];
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('fight.png') });

  // The game host builds the same shell without page chrome or the DEV editor.
  const mounted = page.locator('.game-fight .fight-page');
  await expect(mounted.locator('#guide-card')).toHaveCount(1);
  await expect(mounted.locator('#result-card')).toHaveCount(1);
  await expect(mounted.locator('#training-panel')).toHaveCount(0);
  await expect(mounted.locator('.instructions')).toHaveCount(0);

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

  // The precinct cutscene now opens the real Officer fight; its victory continues to the Animator chapter.
  await playStage(page, 'precinct', { screen: 'fight', stage: 'precinct' });
  fightStages.push('precinct');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Участковый');
  await expect(body(page)).toHaveAttribute('data-opponent', 'Участковый');
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('.worker-hud strong')).toHaveText('УЧАСТКОВЫЙ');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-fight.png') });
  await drainOfficerMagazineByPad(page);
  await winOfficerFight(page);
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#result-copy')).toHaveText('Участковый больше не возражал.');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-result.png') });
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-stage', 'animator');

  // The Animator chapter is a real fight now (#858): the released identity,
  // combat vitals and the named CPU policy, without the temporary label.
  await playStage(page, 'animator', { screen: 'fight', stage: 'animator' });
  fightStages.push('animator');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(body(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'animator');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'animator');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Аниматор');
  await expect(body(page)).toHaveAttribute('data-opponent', 'Аниматор');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('.worker-hud strong')).toHaveText('АНИМАТОР');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await page.screenshot({ path: info.outputPath('animator-fight-1366x768-ru.png') });
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await winAnimatorFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await expect(page.locator('#restart')).toBeHidden();
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'slider');

  // The Slider chapter is a real fight now (#943): the released identity and
  // the named CPU policy, without the temporary label.
  await playStage(page, 'slider', { screen: 'fight', stage: 'slider' });
  fightStages.push('slider');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(body(page)).toHaveAttribute('data-arena', 'underpass');
  await expect(arena(page)).toHaveAttribute('data-arena', 'underpass');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'slider');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'slider');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'underpass');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'slider');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Неформал');
  await expect(body(page)).toHaveAttribute('data-opponent', 'Неформал');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('.worker-hud strong')).toHaveText('НЕФОРМАЛ');
  await expect(page.locator('#worker-hp')).toHaveText('90 / 90');
  await page.screenshot({ path: info.outputPath('slider-fight-1366x768-ru.png') });
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await winSliderFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await expect(page.locator('#restart')).toBeHidden();
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'service');

  // The Angelika chapter is a real fight now (#1090): the released identity,
  // its dummy-slot vitals and the named CPU policy, without the temporary label.
  await playStage(page, 'service', { screen: 'fight', stage: 'service' });
  fightStages.push('service');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(body(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'service');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Анжелика');
  await expect(body(page)).toHaveAttribute('data-opponent', 'Анжелика');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('.worker-hud strong')).toHaveText('АНЖЕЛИКА');
  await expect(page.locator('#worker-hp')).toHaveText('90 / 90');
  await page.screenshot({ path: info.outputPath('angelika-fight-1366x768-ru.png') });
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await winAngelikaFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await expect(page.locator('#restart')).toBeHidden();
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'queue');

  // The Grandma chapter is a real fight now (#1020): the released identity,
  // its dummy-slot vitals and the named CPU policy, without the temporary label.
  await playStage(page, 'queue', { screen: 'fight', stage: 'queue' });
  fightStages.push('queue');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(body(page)).toHaveAttribute('data-arena', 'mfc-queue');
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-queue');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'queue');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'mfc-queue');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бабка');
  await expect(body(page)).toHaveAttribute('data-opponent', 'Бабка');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('.worker-hud strong')).toHaveText('БАБКА');
  await expect(page.locator('#worker-hp')).toHaveText('90 / 90');
  await page.screenshot({ path: info.outputPath('grandma-fight-1366x768-ru.png') });
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await winGrandmaFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await expect(page.locator('#restart')).toBeHidden();
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');

  const temporary = [
    { stage: 'bandit', opponent: 'Бандит', arena: 'mfc-manager-office' },
  ] as const;
  for (const { stage, opponent, arena: arenaId } of temporary) {
    await expect(body(page)).toHaveAttribute('data-stage', stage);
    await playStage(page, stage, { screen: 'fight', stage });
    fightStages.push(stage);
    await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await expect(body(page)).toHaveAttribute('data-arena', arenaId);
    await expect(arena(page)).toHaveAttribute('data-arena', arenaId);
    await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
    await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', stage);
    await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', arenaId);
    await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'story-dummy');
    await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', opponent);
    await expect(body(page)).toHaveAttribute('data-opponent', opponent);
    await expect(page.locator('#game-fight')).toHaveAttribute('data-temporary', 'true');
    await expect(page.locator('.worker-hud strong')).toHaveText('МАНЕКЕН');
    const label = page.locator('#fight-temporary-opponent');
    await expect(label).toHaveText('Временный противник: манекен');
    await expect(label).toBeVisible();
    passiveOpponents.push(await arena(page).getAttribute('data-opponent-character') ?? '');
    temporaryArenas.push(await page.locator('#game-fight').getAttribute('data-arena') ?? '');
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await page.screenshot({ path: info.outputPath(`temporary-${stage}-1366x768-ru.png`) });
    expect(await winPassiveWithKeys(page, async () => {
      await page.screenshot({ path: info.outputPath(`temporary-${stage}-hurt-1366x768-ru.png`) });
    }), `${stage}: a real contact showed the mannequin hurt pose`).toBe(true);
    await expect(arena(page)).toHaveAttribute('data-phase', 'win');
    await expect(body(page)).toHaveAttribute('data-result', 'win');
    await expect(page.locator('#fight-continue')).toBeVisible();
    await expect(page.locator('#restart')).toBeHidden();
    await page.locator('#fight-continue').click();
    await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
    await expect(body(page)).toHaveAttribute('data-stage', stage === 'bandit' ? 'epilogue' : temporary[temporary.findIndex(entry => entry.stage === stage) + 1]!.stage);
  }
  expect(fightStages).toEqual(['worker', 'precinct', 'animator', 'slider', 'service', 'queue', 'bandit']);
  expect(passiveOpponents).toEqual(Array(1).fill('story-dummy'));
  expect(temporaryArenas).toEqual(['mfc-manager-office']);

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
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  expect(Number(await body(page).getAttribute('data-token'))).toBeGreaterThan(token);
  expect(errors).toEqual([]);
});

test('the game host keeps the full arena raster unless a test opts into the reduced backing store', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'device-independent host raster contract');
  test.setTimeout(60_000);
  await reachFight(page, { skipScenes: true });
  const normal = await raster(page);
  expect(normal).toMatchObject({ scale: '1', width: 1600, height: 900 });

  await reachFight(page, { skipScenes: true, renderScale: 0.25 });
  const reduced = await raster(page);
  expect(reduced.scale).toBe('0.25');
  expect(reduced.width).toBe(400);
  expect(reduced.height).toBe(225);
  expect(reduced.cssWidth).toBe(normal.cssWidth);
  expect(reduced.cssHeight).toBe(normal.cssHeight);

  // A later load is isolated: an unsupported value keeps the full backing store and says so.
  await reachFight(page, { skipScenes: true, renderScale: 0.5 });
  const fallback = await raster(page);
  expect(fallback.scale).toBe('1');
  expect(fallback.width).toBe(1600);
  expect(fallback.height).toBe(900);
  expect(fallback.cssWidth).toBe(reduced.cssWidth);
  expect(fallback.cssHeight).toBe(reduced.cssHeight);
});

test('a loss offers a clean retry without the cutscene and a way back to the menu; blur pauses the fight', async ({ page }) => {
  test.setTimeout(120_000);
  await reachFight(page, { skipScenes: true, renderScale: 0.25 });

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

test('the story pause exits to the main menu; the guide and resume keep the fight and a new run starts clean', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await reachFight(page, { skipScenes: true, renderScale: 0.25 });

  // Keyboard: Esc opens the pause, and only the story host offers the menu exit.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#pause-quit')).toBeVisible();
  await expect(page.locator('#pause-quit')).toHaveText('В главное меню');

  // A compact portrait phone keeps the whole pause card, exit included, on screen.
  if (info.project.name === 'desktop') {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.runFor(50);
  }
  await expectInsideViewport(page, '#pause-card');
  // A card taller than the compact arena scrolls inside it, like any long overlay.
  await page.locator('#pause-quit').scrollIntoViewIfNeeded();
  await expectInsideViewport(page, '#pause-quit');
  await expectReachable(page, '#pause-quit');

  // Pointer: the guide opens over the pause and Escape closes it without leaving the fight.
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#guide-card')).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');

  // Back on the full viewport: resume keeps this fight, and a held key never leaks through the pause.
  if (info.project.name === 'desktop') {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.clock.runFor(50);
  }
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.down('d');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.keyboard.up('d');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  const x = await num(page, 'player-x');
  await page.clock.runFor(200);
  expect(await num(page, 'player-x')).toBe(x);

  // Quitting releases the session: the key held at that moment dies with the fight.
  await page.keyboard.down('d');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  const token = Number(await body(page).getAttribute('data-token'));
  await page.locator('#pause-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#arena')).toHaveCount(0);
  await page.keyboard.up('d');
  // Focus lands on the menu's first action for keyboard and pad right away;
  // the exited chapter stays saved, so that first action is Continue.
  await expect(page.locator('#continue')).toBeFocused();

  // A fresh run replaces the saved chapter only after its confirmation.
  await page.locator('#new-game').click();
  await page.locator('#confirm-new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  expect(Number(await body(page).getAttribute('data-token'))).toBeGreaterThan(token);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  const idle = await num(page, 'player-x');
  await page.clock.runFor(300);
  expect(await num(page, 'player-x')).toBe(idle);
  expect(errors).toEqual([]);
});

test('the pause menu exit answers the pad: the menu button pauses and East confirms the exit', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad macro');
  test.setTimeout(120_000);
  await installPad(page);
  await reachFight(page, { skipScenes: true, renderScale: 0.25 });
  await selectPad(page);

  // The physical Menu button pauses like Esc.
  await press(page, 9);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#pause-quit')).toBeVisible();

  // East on the menu layer is Back: it confirms the data-pad-back exit to the menu.
  await press(page, 1);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#arena')).toHaveCount(0);
  // The exited chapter stays saved, so the menu opens on its Continue action.
  await expect(page.locator('#continue')).toBeFocused();
});

test('a fight that finishes loading blurred stays paused through the flow until an explicit resume', async ({ page }) => {
  test.setTimeout(120_000);
  const held = await holdFirstRoute(page, '**/art/fight/manifest.json');
  await openGame(page, { renderScale: 0.25 });
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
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
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#backstory')).toBeFocused();

  await page.reload();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(cutscene(page)).toHaveCount(0);
});

test('the shared sound setting from Settings reaches the real fight muted', async ({ page }) => {
  test.setTimeout(120_000);
  await trackAudio(page);
  await openGame(page, { renderScale: 0.25 });
  await page.locator('#settings').click();
  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#settings-back').click();
  await expect(page.locator('#game-sound')).toHaveCount(0);
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(await audioStates(page)).toEqual([]);
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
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
  await reachFight(page, { fightArtError: true, skipScenes: true, renderScale: 0.25 });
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
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#game-scene').screenshot({ path: info.outputPath('mobile-prologue.png') });
  await page.clock.runFor(1000);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
