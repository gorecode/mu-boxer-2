import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';

/**
 * #940: a Story or Versus fight loads only the art its arena and its two
 * seated fighters need. These routes run the real production entries, record
 * the art requests and keep ordinary keyboard input, so a missing drawing of a
 * fighter outside the match can neither delay nor cancel the launch.
 */
const origin = harness.previewBase;
const gameUrl = `${origin}/game.html?renderScale=0.25`;
const arena = (page: Page) => page.locator('#arena');
const hpOf = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

/** Every request under the fight art folder, by file name, in order. */
function artLog(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', request => {
    const marker = '/art/fight/';
    const url = request.url();
    const at = url.indexOf(marker);
    if (at >= 0) requests.push(url.slice(at + marker.length));
  });
  return requests;
}

/**
 * Sprite files that belong to fighters outside the seated lineup. The comic
 * recoil cel (#948) and the Hair Whirl spin cels (#975) are Boxer art even
 * though their file names start with slider-.
 */
const BOXER_RECOIL = 'slider-jab-boxer-react.webp';
const BOXER_HAIR_WHIRL_SPIN = ['slider-hair-whirl-boxer-0.webp', 'slider-hair-whirl-boxer-1.webp'] as const;
const BOXER_SLIDER_ART = new Set<string>([BOXER_RECOIL, ...BOXER_HAIR_WHIRL_SPIN]);
const OUTSIDER = /^(animator-|officer-|dog-|story-dummy-|slider-)/;
const outsiders = (names: string[]): string[] =>
  names.filter(name => !BOXER_SLIDER_ART.has(name) && OUTSIDER.test(name));

async function seed(page: Page, options: { stage?: string; locale?: 'ru' | 'en' } = {}): Promise<void> {
  await page.addInitScript(({ stage, locale }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'warmup', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    if (stage) localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage }));
  }, { stage: options.stage ?? null, locale: options.locale ?? 'ru' });
  await page.clock.install({ time: new Date('2026-12-18T09:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-12-18T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
}

/** Enters the seeded Story stage through the menu and its cutscene. */
async function enterStory(page: Page, stage: string): Promise<void> {
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', stage);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
}

/** True once the arena canvas holds more than one colour: a rendered frame. */
async function frameRendered(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena');
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return false;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let at = 4; at < data.length; at += 4 * 89) {
      if (data[at] !== data[0] || data[at + 1] !== data[1] || data[at + 2] !== data[2]) return true;
    }
    return false;
  });
}

/** Launches a CPU Versus match with an explicit pair; the arena step stays on the default courtyard. */
async function launchVersus(page: Page, p1: string, cpu: string): Promise<void> {
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1}`).click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, cpu);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
}

async function waitFighting(page: Page): Promise<void> {
  for (let i = 0; i < 120 && (await arena(page).getAttribute('data-phase')) !== 'fighting'; i += 1) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

test('the opening Story fight starts and lands a hit while every outsider sprite URL fails', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  // The fighters outside the match are configured to fail: none of their art may be requested at all.
  for (const pattern of ['**/art/fight/animator-*', '**/art/fight/officer-*', '**/art/fight/dog-*', '**/art/fight/story-dummy-*']) {
    await page.route(pattern, route => route.abort());
  }
  await page.route('**/art/fight/slider-*', route => (
    [...BOXER_SLIDER_ART].some(name => route.request().url().endsWith(`/${name}`)) ? route.continue() : route.abort()
  ));
  const requests = artLog(page);
  await seed(page, { stage: 'worker' });
  const beforeFight = requests.length;
  await enterStory(page, 'worker');

  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 60_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Рабочий');
  expect(await frameRendered(page), 'the first rendered frame').toBe(true);
  await waitFighting(page);

  const fightRequests = requests.slice(beforeFight);
  const loads = (prefix: string): boolean => fightRequests.some(name => name.startsWith(prefix));
  expect(fightRequests).toContain('manifest.json');
  expect(loads('boxer-'), 'the Boxer base set').toBe(true);
  expect(loads('worker-'), 'the Worker base set').toBe(true);
  expect(loads('walk/'), 'the Boxer walk strip').toBe(true);
  expect(loads(BOXER_RECOIL), 'the Boxer comic recoil travels with the Boxer seat').toBe(true);
  expect(BOXER_HAIR_WHIRL_SPIN.every(name => fightRequests.includes(name)), 'the Boxer Hair Whirl spin cels travel with the Boxer seat').toBe(true);
  expect(outsiders(fightRequests), 'outsider sprite requests').toEqual([]);

  // A real hit with ordinary controls: walk in and jab until the opponent's health drops.
  await arena(page).focus();
  const before = await hpOf(page, 'worker');
  let after = before;
  for (let i = 0; i < 240 && after >= before; i += 1) {
    await page.keyboard.down('d'); await page.clock.runFor(120); await page.keyboard.up('d');
    await page.keyboard.press('j'); await page.clock.runFor(150);
    after = await hpOf(page, 'worker');
  }
  expect(after, 'the Boxer jab never connected').toBeLessThan(before);
  expect(errors).toEqual([]);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('story-scoped-load.png') });
});

test('a Versus matchup loads both seats, renders the Officer dog and requests no other fighter art', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard chord with canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artLog(page);
  await seed(page);
  await launchVersus(page, 'officer', 'boxer');
  const beforeFight = requests.length;
  await page.locator('#arena-start').click();
  await expect(page.locator('.versus-fight')).toBeVisible();
  await waitFighting(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'boxer');

  const fightRequests = requests.slice(beforeFight);
  // The lobby already shows the seated portraits, so the load may reuse their cached first cels.
  const loads = (prefix: string): boolean => fightRequests.some(name => name.startsWith(prefix));
  expect(loads('officer-'), 'the Officer base set').toBe(true);
  expect(loads('officer-light-'), 'the Officer light set').toBe(true);
  expect(loads('dog-'), 'the shepherd').toBe(true);
  expect(loads('boxer-'), 'the Boxer base set').toBe(true);
  expect(loads(BOXER_RECOIL), 'the Boxer comic recoil travels with the Boxer seat').toBe(true);
  expect(BOXER_HAIR_WHIRL_SPIN.every(name => fightRequests.includes(name)), 'the Boxer Hair Whirl spin cels travel with the Boxer seat').toBe(true);
  expect(fightRequests.filter(name => !BOXER_SLIDER_ART.has(name) && /^(animator-|story-dummy-|slider-)/.test(name)), 'outsider sprite requests').toEqual([]);

  // The optional prop sprite: the dog chord on ordinary controls, and the bite it lands.
  await arena(page).focus();
  const before = await hpOf(page, 'worker');
  await page.keyboard.down('w'); await page.clock.runFor(60);
  await page.keyboard.press('k'); await page.clock.runFor(60);
  await page.keyboard.up('w');
  await expect.poll(async () => {
    await page.clock.runFor(200);
    return hpOf(page, 'worker');
  }, { message: 'the summoned dog never bit', timeout: 30_000 }).toBeLessThan(before);
  expect(await frameRendered(page), 'the frame with the dog').toBe(true);
  expect(errors).toEqual([]);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('versus-officer-dog.png') });
});

test('a mirror matchup requests every shared sprite once', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route');
  test.setTimeout(240_000);
  const requests = artLog(page);
  await seed(page);
  await launchVersus(page, 'boxer', 'boxer');
  const beforeFight = requests.length;
  await page.locator('#arena-start').click();
  await expect(page.locator('.versus-fight')).toBeVisible();
  await waitFighting(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'boxer');

  const sprites = requests.slice(beforeFight).filter(name => name !== 'manifest.json' && !name.startsWith('arena'));
  expect(sprites.length).toBeGreaterThan(0);
  expect(sprites.filter((name, at) => sprites.indexOf(name) !== at), 'a shared sprite was requested twice').toEqual([]);
  expect(sprites.filter(name => name === BOXER_RECOIL), 'the mirror still loads the Boxer recoil once').toEqual([BOXER_RECOIL]);
  expect(BOXER_HAIR_WHIRL_SPIN.map(name => sprites.filter(file => file === name)), 'the mirror still loads each Boxer Hair Whirl spin cel once').toEqual([['slider-hair-whirl-boxer-0.webp'], ['slider-hair-whirl-boxer-1.webp']]);
  expect(outsiders(sprites)).toEqual([]);
});

test('a failed required sprite offers recovery, and the restored resource retries into the fight', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'recovery route');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/art/fight/boxer-0.webp', route => route.abort());
  await seed(page, { stage: 'worker' });
  await enterStory(page, 'worker');

  await expect(page.locator('.game-recovery')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.game-error')).toBeVisible();
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#quit')).toBeVisible();

  // Restoring the resource and retrying launches the same stage.
  await page.unroute('**/art/fight/boxer-0.webp');
  await page.locator('#retry').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 60_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  await waitFighting(page);
  expect(errors).toEqual([]);
});

test('the Story pause guide stays on the Boxer catalog and does not fetch Officer art', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pause guide route');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artLog(page);
  await seed(page, { stage: 'worker' });
  await enterStory(page, 'worker');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 60_000 });
  await waitFighting(page);
  const beforeGuide = requests.length;
  expect(outsiders(requests.slice(0, beforeGuide)), 'the fight load stays scoped').toEqual([]);

  await arena(page).focus();
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await expect(page.locator('#guide-groups button[data-group="shot"]')).toHaveCount(0);
  await expect(page.locator('#guide-groups button[data-group="dog"]')).toHaveCount(0);
  await page.locator('#guide-groups button[data-group="punches"]').click();
  await page.locator('#guide-list button[data-id="overhand"]').click();
  await expect(page.locator('#guide-preview')).toHaveAttribute('data-preview', 'live', { timeout: 60_000 });
  await expect(page.locator('#guide-preview-note')).toBeHidden();
  expect(outsiders(requests.slice(beforeGuide)), 'the Boxer guide stays on seated art').toEqual([]);
  expect(errors).toEqual([]);
});
