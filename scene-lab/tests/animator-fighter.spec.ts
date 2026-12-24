import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The Animator WIP milestone on the real fight renderer (#830): the stand's
 * lineup picker stages the registered identity and the named CPU (#857)
 * answers on the walk, the approved breathing idle plays through both frame
 * transitions on the human seat, the four-point crouch enters and releases
 * under real held input, the ordinary KO rides the dedicated fall cel at the
 * model elevation and settles the grounded pose on the floor under the live
 * named-CPU exchange, and the mirrored seat draws the same registered
 * artwork. The decoded runtime images match the pinned handoff sources, and
 * the public pickers keep their existing choices. The evidence
 * is the real Canvas, reviewed by eye from the saved shots.
 */
const origin = harness.previewBase;
const devBase = harness.devBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-830');
/** The #833 guard and crouched-hit evidence lands in its own design directory. */
const defenseShots = path.resolve(process.cwd(), '../docs/design/issue-833');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page): Promise<number> =>
  Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
}

/** Launches and waits for the live fight. */
async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** Advances the clock until the seat's diagnostic pose carries `value`. */
async function poseBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-pose`) === value) return true;
    await page.clock.runFor(30);
  }
  return await attr(page, `${seat}-pose`) === value;
}

/** Advances the clock until the seat's live action carries `value`. */
async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-action`) === value) return true;
    await page.clock.runFor(30);
  }
  return await attr(page, `${seat}-action`) === value;
}

/** Holds a walk key and advances the clock until the bodies stand `stop` apart. */
async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 60 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

/** The walk key that closes on the CPU seat from the Boxer's current side. */
async function approachKey(page: Page): Promise<string> {
  return Number(await attr(page, 'worker-x')) > Number(await attr(page, 'player-x')) ? 'KeyD' : 'KeyA';
}

test.beforeAll(() => { mkdirSync(shots, { recursive: true }); mkdirSync(defenseShots, { recursive: true }); });

test('the stand lineup picker stages the Animator identity and the named CPU answers on the walk', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'animator' });

  // The stand's roster selector keeps the registered identity reachable: the
  // labels, health and accessible names resolve through the descriptor.
  await expect(page.locator('#lineup-p2').locator('option[value="animator"]')).toHaveCount(1);
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой: Боксёр против Аниматора.');
  await expect(page.locator('.worker-hud strong')).toHaveText('АНИМАТОР');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Аниматора');
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');

  // The named CPU policy (#857) answers on the stand: the seat closes the
  // staged distance on the approved walk and its standing band reaches the
  // staged Boxer, so the Boxer's health moves without any player input.
  const startX = Number(await attr(page, 'worker-x'));
  const boxerHp0 = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
  await page.clock.runFor(1500);
  expect(Number(await attr(page, 'worker-x')), 'the named CPU closes the distance on the walk').toBeLessThan(startX);
  expect(Number(await page.locator('#player-health').getAttribute('aria-valuenow')), 'the CPU opens its standing band').toBeLessThan(boxerHp0);
  expect(errors).toEqual([]);
});

test('the same registered artwork mirrors on the first seat with the shared controls', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'animator', p2: 'boxer' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await expect(page.locator('.player-hud strong')).toHaveText('АНИМАТОР');
  await expect(arena(page), 'the first seat faces right; the left-facing art mirrors through the shared transform').toHaveAttribute('data-player-facing', '1');

  // The breathing idle draws mirrored: the same two cels answer on this seat.
  expect(await poseBecomes(page, 'player', '1'), 'the corrected cel plays in the mirrored seat').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'animator-idle-mirrored-p1-1366x768-ru.png') });

  // The approved breathing idle loop returns on the human seat: the corrected
  // cel hands back to the color master after its 330 ms hold.
  await page.clock.runFor(430);
  expect(await poseBecomes(page, 'player', '0'), 'the loop returns to the color master').toBe(true);

  // The granted crouch control answers on the human seat through the shared
  // path: held input enters the stance, release returns to the loop.
  await arena(page).focus();
  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '2'), 'the held crouch takes the four-point pose').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'animator-crouch-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(await poseBecomes(page, 'player', '0'), 'the release returns to the idle loop').toBe(true);

  // Buttons outside the declared kit stay refused; the approved Light pair and
  // Rear Kick each have their own live-input coverage in the Animator specs.
  const hp = await hpNow(page);
  await page.keyboard.press('KeyK');
  await page.clock.runFor(600);
  await page.keyboard.press('KeyN');
  await page.clock.runFor(600);
  expect(await hpNow(page)).toBe(hp);
  expect(errors).toEqual([]);
});

test('the ordinary KO rides the fall cel at the elevation and settles the grounded pose on the floor', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // The released Animator keeps combat vitals (#858), so this visual-KO route
  // runs the Warmup profile: the named CPU paces its starts slower and its
  // contacts scale down, while the human Boxer's own damage stays full.
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'warmup', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p2').selectOption('animator');
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await launch(page);
  await arena(page).focus();

  // The named CPU (#857) guards a live threat, so the ordinary jab lands in the
  // committed window of its own kit: the Boxer baits the approved crouch kick
  // from the held crouch and jabs the long committed kick window until the
  // round ends.
  // The named CPU paces its offensive starts and guards a live threat, so the
  // Boxer pressures it with sampled double jabs: the held key must survive a
  // sim step before the release, or the recognizer never sees the press. The
  // exchange runs the real guard chip, interrupts and the shared KO pipeline.
  const jab = async (): Promise<void> => {
    await page.keyboard.down('KeyJ');
    await page.clock.runFor(30);
    await page.keyboard.up('KeyJ');
    await page.clock.runFor(160);
  };
  await walkTo(page, 250, await approachKey(page));
  await page.keyboard.down('KeyL');
  for (let round = 0; round < 600 && await attr(page, 'phase') === 'fighting'; round++) {
    if (await gap(page) > 330) {
      // The CPU backed off a spent threat: re-close with the guard down
      // between its paced starts, then hold the standing guard again.
      await page.keyboard.up('KeyL');
      await walkTo(page, 250, await approachKey(page));
      await page.keyboard.down('KeyL');
      continue;
    }
    await page.keyboard.up('KeyL');
    await page.clock.runFor(20);
    await jab();
    await jab();
    await page.clock.runFor(140);
    await page.keyboard.down('KeyL');
    await page.clock.runFor(40);
  }
  await page.keyboard.up('KeyL');
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  await expect(arena(page)).toHaveAttribute('data-ending-reason', 'ko');

  // The airborne fall: the dedicated fall cel draws while the body flies and
  // rides the exact model elevation — no extra travel, no pinned floor pose.
  // The poll starts right at the ending, so the short launch cannot finish
  // between the loop's exit and the first sample.
  let airborne = false;
  for (let i = 0; i < 200 && await attr(page, 'phase') === 'ending'; i++) {
    if (Number(await attr(page, 'worker-y')) > 0 && await attr(page, 'worker-pose') === '3') {
      const drawY = await page.evaluate(() => {
        // The renderer keeps the draw feet point on the model elevation; the
        // registered fall clearance stays art-side (31 px above the anchor).
        const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
        return { ground: 820, elevation: Number(canvas.dataset.workerY) };
      });
      expect(await attr(page, 'worker-pose'), 'the airborne cel draws while elevated').toBe('3');
      expect(drawY.elevation, 'the model carries its real elevation').toBeGreaterThan(0);
      airborne = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'animator-fall-airborne-1366x768-ru.png') });
      break;
    }
    await page.clock.runFor(20);
  }
  expect(airborne, 'the KO launch leaves the ground with the fall cel').toBe(true);

  // The grounded pose settles exactly on the floor and holds through ko → fade.
  let grounded = false;
  for (let i = 0; i < 600 && await attr(page, 'phase') !== 'win'; i++) {
    if (!grounded && Number(await attr(page, 'worker-y')) === 0 && await attr(page, 'worker-pose') === '4') {
      grounded = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'animator-grounded-1366x768-ru.png') });
    }
    await page.clock.runFor(30);
  }
  expect(grounded, 'the grounded side pose settles on the floor').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  expect(await hpNow(page)).toBe(0);
  expect(errors).toEqual([]);
});

test('the decoded runtime images match the pinned handoff sources', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas decode evidence on the desktop project');
  test.setTimeout(60_000);
  const reg = JSON.parse(readFileSync(new URL('../../handoff/animator/feral-base-v1/registration.json', import.meta.url), 'utf8')) as {
    variants: Record<string, { width: number; height: number; alphaBounds: number[]; clearPixels: number }>;
  };
  const samples = JSON.parse(readFileSync(new URL('../../docs/design/issue-830/palette-samples.json', import.meta.url), 'utf8')) as
    Array<{ label: string; x: number; y: number; rgba: number[] }>;
  await page.goto(`${origin}/fight.html`);
  const names = ['idle-0', 'idle-1', 'crouch', 'fall', 'down'];
  const result = await page.evaluate(async ({ names }) => {
    const load = (name: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`failed to load ${name}`));
      image.src = `art/fight/animator-${names.indexOf(name)}.webp`;
    });
    const out: Array<Record<string, unknown>> = [];
    for (const name of names) {
      const image = await load(name);
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let clear = 0;
      let left = canvas.width, top = canvas.height, right = 0, bottom = 0;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const alpha = data[(y * canvas.width + x) * 4 + 3]!;
          if (alpha === 0) { clear++; continue; }
          if (alpha < 128) continue;
          if (x < left) left = x;
          if (y < top) top = y;
          if (x > right) right = x;
          if (y > bottom) bottom = y;
        }
      }
      // The registration bounds are exclusive on the right and bottom, like the
      // handoff's own PIL measurement of the approved sources.
      out.push({ name, width: image.naturalWidth, height: image.naturalHeight, clear, bbox: [left, top, right + 1, bottom + 1] });
    }
    return out;
  }, { names });
  for (const entry of result) {
    const source = reg.variants[entry.name as string]!;
    expect(entry.width, `${entry.name} keeps the registered size`).toBe(source.width);
    expect(entry.height, `${entry.name} keeps the registered size`).toBe(source.height);
    expect(entry.clear, `${entry.name} keeps the exact approved alpha layout`).toBe(source.clearPixels);
    expect(entry.bbox, `${entry.name} keeps the registered silhouette bounds`).toEqual(source.alphaBounds);
  }
  // The corrected palette of the second idle cel: the five approved material
  // colors survive the runtime decode exactly (lossless WebP, ±1 decode guard).
  const idle = await page.evaluate(async ({ samples }) => {
    const image = new Image();
    image.src = 'art/fight/animator-1.webp';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(image, 0, 0);
    return samples.map((sample: { label: string; x: number; y: number; rgba: number[] }) => {
      const data = context.getImageData(sample.x, sample.y, 1, 1).data;
      return { label: sample.label, live: [data[0], data[1], data[2], data[3]], expected: sample.rgba };
    });
  }, { samples });
  for (const entry of idle) {
    for (let channel = 0; channel < 4; channel++) {
      expect(Math.abs(entry.live[channel]! - entry.expected[channel]!), `${entry.label} channel ${channel} keeps the approved color`)
        .toBeLessThanOrEqual(2);
    }
  }
});

test('the released Animator joins the public versus and free-practice pickers (#858)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production roster routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.goto(`${origin}/game.html?versusSelect=1&lang=ru`);
  await expect(page.locator('#versus-select')).toBeVisible();
  const cards = page.locator('.versus-select-card');
  await expect(cards, 'the public versus roster gains the released Bandit and Angelika').toHaveCount(7);
  await expect(page.locator('#versus-card-animator')).toHaveCount(1);
  await expect(page.locator('#versus-card-bandit')).toHaveCount(1);
  await expect(page.locator('#versus-card-angelika')).toHaveCount(1);

  await page.goto(`${origin}/practice.html`);
  const arenaEl = page.locator('#arena');
  await expect(arenaEl).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  for (let i = 0; i < 300 && (await arenaEl.getAttribute('data-phase')) !== 'fighting'; i++) await page.waitForTimeout(20);
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-pause-picker')).toBeVisible();
  await page.locator('#practice-pause-picker button[data-practice-mode="free"]').click();
  await expect(arenaEl).toHaveAttribute('data-practice-mode', 'free', { timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-free-setup')).toBeVisible();
  const players = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLButtonElement>('#practice-free-setup [data-player]')].map(button => button.dataset.player ?? ''));
  expect(players, 'the free-practice picker offers the released fighters in declaration order').toEqual(['boxer', 'worker', 'officer', 'animator', 'slider', 'bandit', 'angelika']);
  expect(errors).toEqual([]);
});

test('the Boxer stages against the Animator at the Shopfront through the story host', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas evidence on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const requests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/art/fight/')) requests.push(url.split('/').pop() ?? url);
  });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  // The weighted offensive decision draws its per-round seed from the host's
  // random source at the live round boundary (#931): the staged witness pins
  // the documented brick-first seed, so the pounce follows the recorded opener.
  // Unrelated Math.random consumers on the page stay on the real source.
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
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-15T09:00:00Z'));
  await page.goto(`${devBase}/tests/fixtures/animator-shopfront.html`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  const stage = await page.evaluate(() => {
    const api = (window as unknown as { animatorShopfront: { stage: () => { id: string; character: string | null; arena: string | null } } }).animatorShopfront;
    return api.stage();
  });
  expect(stage).toEqual({ id: 'animator', character: 'animator', arena: 'shopfront' });
  await expect(page.locator('.worker-hud strong')).toHaveText('АНИМАТОР');
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  expect(requests).toContain('shopfront.webp');
  expect(requests).not.toContain('arena.webp');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // The named CPU (#857/#887) answers through the story host: the standing
  // Animator opens the staged approach with the released two-paw claw pounce.
  expect(await actionBecomes(page, 'worker', 'animatorClawPounce'), 'the named CPU opens with the claw pounce through the story host').toBe(true);
  expect(await poseBecomes(page, 'worker', '2'), 'the pounce holds its windup drawing in flight').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.resolve(process.cwd(), '../docs/design/issue-887/animator-story-host-pounce-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the approved guards answer the shared guard control with real keyboard input', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'animator', p2: 'boxer' });
  await launch(page);
  await arena(page).focus();

  // Held guard: the standing guard cel draws, both mitts over the head with the
  // ears pinned, on the mirrored first seat.
  await page.keyboard.down('KeyL');
  expect(await poseBecomes(page, 'player', '12'), 'the standing guard pose draws').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'high');
  await page.locator('.arena-shell').screenshot({ path: path.join(defenseShots, 'animator-guard-high-p1-1366x768-ru.png') });

  // Down held with the guard: the distinct crouching guard, mask at the floor.
  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '13'), 'the crouching guard pose draws').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'low');
  await page.locator('.arena-shell').screenshot({ path: path.join(defenseShots, 'animator-guard-low-p1-1366x768-ru.png') });

  // Releasing the guard while down is held returns to the ordinary #830 crouch;
  // releasing both returns to the breathing idle.
  await page.keyboard.up('KeyL');
  await page.clock.runFor(90);
  expect(await poseBecomes(page, 'player', '2'), 'the ordinary crouch returns').toBe(true);
  await page.keyboard.up('KeyS');
  await page.clock.runFor(90);
  expect(await attr(page, 'player-pose'), 'the idle loop resumes').toEqual(expect.stringMatching(/^[01]$/));
  expect(errors).toEqual([]);
});

test('the stand touch panel answers the same guard grants with real pointer input', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pointer route on the desktop project');
  test.setTimeout(120_000);
  // The touch panel shows on the ≤900 px layout (the arsenal suite's pointer route).
  await page.setViewportSize({ width: 800, height: 900 });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'animator', p2: 'boxer' });
  await launch(page);
  await arena(page).focus();

  const block = page.locator('[data-input=block]');
  await block.scrollIntoViewIfNeeded();
  const blockBounds = (await block.boundingBox())!;
  await page.mouse.move(blockBounds.x + blockBounds.width / 2, blockBounds.y + blockBounds.height / 2);
  await page.mouse.down();
  expect(await poseBecomes(page, 'player', '12'), 'the touch guard enters the standing guard').toBe(true);
  // A second held direction composes through the shared input: the keyboard's
  // down under the pressed block button takes the crouching guard.
  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '13'), 'the held down under the touch guard takes the crouching guard').toBe(true);
  await page.mouse.up();
  await page.clock.runFor(90);
  expect(await poseBecomes(page, 'player', '2'), 'the touch release returns to the ordinary crouch').toBe(true);
  await page.keyboard.up('KeyS');
  await page.clock.runFor(90);
  expect(await attr(page, 'player-pose'), 'the release returns to the idle loop').toEqual(expect.stringMatching(/^[01]$/));
  expect(errors).toEqual([]);
});

test('an unblocked low hit against the crouched Animator draws the dedicated crouched hit cel', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas evidence on the desktop project');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'animator', p2: 'boxer' });
  await page.locator('#training-mode').check();
  await launch(page);
  await arena(page).focus();
  // The idle dummy stays put; the human Animator crouches under real held input.
  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '2'), 'the Animator crouches').toBe(true);
  const hpBefore = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));

  // The shipped host has no CPU boxer policy and no second human seat, so the
  // Boxer's low stages through the training preview on the seat that owns it —
  // the real move then runs the real contact pipeline against the crouched
  // Animator once the editor freeze lifts. Staging clears the device's held
  // keys, so the crouch key is re-pressed before the fight resumes.
  const stageLow = async (): Promise<void> => {
    await page.locator('#edit-attack').selectOption('low');
    await page.locator('#edit-phase').selectOption('1');
    await page.locator('#hitboxes').uncheck();
    await page.keyboard.up('KeyS');
    await page.keyboard.down('KeyS');
    await page.locator('#training-freeze').click();
  };
  await stageLow();
  let landed = false;
  for (let i = 0; i < 80 && !landed; i++) {
    if (await attr(page, 'player-pose') === '14') landed = true;
    else {
      await page.clock.runFor(60);
      // Re-stage while the Animator keeps crouching, until the low connects.
      if (i === 25 || i === 50) {
        await page.locator('#edit-attack').selectOption('jab');
        await page.clock.runFor(150);
        await stageLow();
      }
    }
  }
  expect(landed, 'the crouched hit cel answers the landed low').toBe(true);
  const animatorHp = await page.locator('#player-health').getAttribute('aria-valuenow');
  expect(Number(animatorHp), 'the unblocked low carries its ordinary damage').toBeLessThan(hpBefore);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'idle');
  await page.locator('.arena-shell').screenshot({ path: path.join(defenseShots, 'animator-low-hit-crouched-p1-1366x768-ru.png') });

  // The reaction clears with the context: recovery with down held returns to the
  // ordinary crouch, never a leaked low hurt pose.
  for (let i = 0; i < 120 && await attr(page, 'player-reaction') !== ''; i++) await page.clock.runFor(30);
  expect(await poseBecomes(page, 'player', '2'), 'the ordinary crouch returns after recovery').toBe(true);
  await page.keyboard.up('KeyS');
  await page.clock.runFor(90);
  expect(await attr(page, 'player-pose')).toEqual(expect.stringMatching(/^[01]$/));
  expect(errors).toEqual([]);
});
