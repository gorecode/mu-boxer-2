import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The staged Slider base kit on the real DEV surfaces (#944): the stand's
 * lineup picker stages the registered identity in either seat, the declared
 * base controls answer real keyboard input (the sustained four-cel advance,
 * the rewinding retreat, the crouch, both rock-horns guards), the Boxer's
 * reaching strike takes the dedicated hurt pose, the ordinary KO rides the
 * airborne falling cel and settles the grounded pose near the boundary wall,
 * and undeclared buttons start nothing. The Animation Viewer stages the
 * identity through the selector and a direct link, the Camera, Lighting and
 * Get-up labs stage the registry lineup, the public pickers offer the released
 * identity, the Story Underpass enters with the released Slider opponent, and
 * the decoded runtime images match the pinned handoff sources. The named CPU
 * policy (#949) walks and scores on the stand. The evidence is the real Canvas,
 * reviewed by eye from the saved shots in docs/design/issue-944/.
 */
const origin = harness.previewBase;
const devBase = harness.devBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-944');
const releaseShots = path.resolve(process.cwd(), '../docs/verification/issue-943');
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
  await page.clock.install({ time: new Date('2026-12-18T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-18T10:00:00Z'));
}

/** Launches and waits for the live fight. */
async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

/** Advances the clock until the seat's diagnostic pose carries `value` (the stand's resolved-pose contract). */
async function poseBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-pose`) === value) return true;
    await page.clock.runFor(30);
  }
  return await attr(page, `${seat}-pose`) === value;
}

/** Opens the lab settings panel: the labs' own click route, with a frozen-layout fallback. */
async function openLabPanel(page: Page): Promise<void> {
  const panel = page.locator('details.lab-panel');
  if (!(await panel.evaluate(element => (element as HTMLDetailsElement).open))) {
    await page.locator('.lab-panel > summary').click({ timeout: 10_000 }).catch(() => {
      return panel.evaluate(element => { (element as HTMLDetailsElement).open = true; });
    });
  }
}

/** Advances the clock until the seat's diagnostic walk position carries `value`. */
async function walkCelBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-walk-cel`) === value) return true;
    await page.clock.runFor(30);
  }
  return await attr(page, `${seat}-walk-cel`) === value;
}

/** Holds a walk key and advances the clock until the bodies stand `stop` apart. */
async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 90 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
  mkdirSync(releaseShots, { recursive: true });
});

test('the stand lineup picker stages the staged Slider and the named CPU answers on the walk', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'slider' });

  // The stand's roster selector keeps the registered identity reachable: the
  // labels, health and accessible names resolve through the descriptor.
  await expect(page.locator('#lineup-p2').locator('option[value="slider"]')).toHaveCount(1);
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой: Боксёр против Неформала.');
  await expect(page.locator('.worker-hud strong')).toHaveText('НЕФОРМАЛ');
  await expect(page.locator('#worker-hp')).toHaveText('90 / 90');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Неформала');
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'slider');

  // The named CPU policy (#949, #1006) answers on the stand: the seat closes
  // the staged distance on the approved walk and its first choice Underfoot
  // reaches the Boxer through the committed low. The countdown already lets
  // that walk start, so the opening pose is live movement rather than the
  // idle cel.
  const spawnX = 1170;
  const boxerHp0 = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
  let sawWalk = Number(await attr(page, 'worker-x')) < spawnX;
  let sawSlide = false;
  for (let i = 0; i < 160 && !sawSlide; i++) {
    await page.clock.runFor(50);
    sawWalk ||= Number(await attr(page, 'worker-x')) < spawnX;
    sawSlide = (await attr(page, 'worker-action')) === 'sliderKneeSlide';
  }
  expect(sawWalk, 'the named CPU closes the distance on the walk').toBe(true);
  expect(sawSlide, 'the named CPU opens with Underfoot, the first offensive choice').toBe(true);
  await page.clock.runFor(400);
  expect(Number(await page.locator('#player-health').getAttribute('aria-valuenow')), 'the CPU opener can score').toBeLessThan(boxerHp0);
  expect(errors).toEqual([]);
});

test('the staged base controls answer the stand with real keyboard input', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'slider', p2: 'boxer' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  await expect(arena(page), 'the first seat faces right; the left-facing art mirrors through the shared transform').toHaveAttribute('data-player-facing', '1');
  await expect(page.locator('.player-hud strong')).toHaveText('НЕФОРМАЛ');

  // Sustained advance walks through all four distinct cels in order; each cel
  // leaves one real stand capture at game scale.
  const walked: string[] = [];
  await page.keyboard.down('KeyD');
  for (let cel = 0; cel < 4; cel++) {
    expect(await walkCelBecomes(page, 'player', String(cel)), `the advance reaches walk cel ${cel + 1}`).toBe(true);
    walked.push(await attr(page, 'player-walk-cel'));
    await page.locator('.arena-shell').screenshot({ path: path.join(shots, `slider-walk-cel${cel + 1}-p1-1366x768-ru.png`) });
    await page.clock.runFor(60);
  }
  await page.keyboard.up('KeyD');
  expect(walked, 'the ordered near/far leg cycle').toEqual(['0', '1', '2', '3']);

  // Retreat rewinds the same cels: the walk phase replays backward.
  const rewound: number[] = [];
  let last = 3;
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 60 && rewound.length < 2; i++) {
    await page.clock.runFor(40);
    const raw = await attr(page, 'player-walk-cel');
    if (raw !== '' && Number(raw) < last) { rewound.push(Number(raw)); last = Number(raw); }
  }
  await page.keyboard.up('KeyA');
  expect(rewound.length, 'the retreat rewinds through the cycle').toBeGreaterThanOrEqual(2);
  expect(rewound[0]!, 'the rewound cels decrease').toBeGreaterThan(rewound[1]!);

  // The held crouch takes the four-point pose; release returns to the idle.
  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '5'), 'the held crouch takes the crouch pose').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'slider-crouch-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-pose'), 'the release returns to the idle stance').toBe('0');

  // The guards: held block takes the standing rock-horns guard, block under
  // held down takes the low guard, release returns to the idle.
  await page.keyboard.down('KeyL');
  expect(await poseBecomes(page, 'player', '6'), 'the standing guard pose draws').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'high');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'slider-guard-high-p1-1366x768-ru.png') });
  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '7'), 'the low guard pose draws under held down').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'low');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'slider-guard-low-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-pose'), 'the guard release returns to the idle stance').toBe('0');

  // The standing Light jab now answers KeyJ; the declared Heavy answers KeyK
  // with the double-palm Encore (#962); undeclared buttons and jump stay refused.
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'KeyJ starts the left rock-horns jab').toBe('sliderJabLeft');
  await page.clock.runFor(400);
  expect(await attr(page, 'player-action'), 'the jab recovers').toBe('');
  await page.keyboard.press('KeyK');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'KeyK starts the standing Encore').toBe('sliderEncore');
  await page.clock.runFor(1200);
  expect(await attr(page, 'player-action'), 'the heavy recovers').toBe('');
  const opponentHp = await hpNow(page);
  for (const key of ['KeyU', 'Space', 'KeyN']) {
    await page.keyboard.press(key);
    await page.clock.runFor(400);
    expect(await attr(page, 'player-action'), `${key} starts no action`).toBe('');
    expect(await hpNow(page), `${key} scores nothing`).toBe(opponentHp);
  }
  expect(errors).toEqual([]);
});

test('the reaching strike takes the dedicated hurt pose on the staged CPU', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'slider' });
  await launch(page);
  // The pinned handoff scale keeps the staged silhouette at its approved
  // standing height, so the Boxer closes and answers with the held-down body
  // strike: the head-height punches pass over the approved silhouette.
  // The named CPU guards a live threat, so the strike retries through the
  // Slider's own recovery windows until the dedicated hurt pose draws.
  await walkTo(page, 170, 'KeyD');
  const hp0 = await hpNow(page);
  let hurt = false;
  for (let i = 0; i < 24 && !hurt; i++) {
    if (await gap(page) > 220) await walkTo(page, 170, 'KeyD');
    await page.keyboard.down('KeyS');
    await page.keyboard.press('KeyJ');
    await page.keyboard.up('KeyS');
    hurt = await poseBecomes(page, 'worker', '8');
    if (!hurt) await page.clock.runFor(280);
  }
  expect(hurt, 'the dedicated hurt pose answers the standing hit').toBe(true);
  expect(await hpNow(page), 'the ordinary contact lands').toBeLessThan(hp0);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'slider-hurt-p2-1366x768-ru.png') });
  await page.clock.runFor(900);
  expect(await attr(page, 'worker-pose'), 'the hurt clears back to the idle stance').toBe('0');
  expect(errors).toEqual([]);
});

test('the KO rides the airborne fall and settles the grounded pose near the boundary wall', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'slider' });
  await launch(page);

  // The Boxer pushes the staged CPU along the floor into the right boundary
  // with real body pressure, then finishes the short catalog path with the
  // reaching strike: the grounded KO pose settles near the wall.
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 240 && Number(await attr(page, 'worker-x')) < 1330; i++) await page.clock.runFor(60);
  await page.keyboard.up('KeyD');
  expect(Number(await attr(page, 'worker-x')), 'the body pressure carries the staged CPU to the boundary band').toBeGreaterThan(1200);

  await page.keyboard.down('KeyL');
  for (let round = 0; round < 80 && await attr(page, 'phase') === 'fighting'; round++) {
    if (await gap(page) > 260) {
      await page.keyboard.up('KeyL');
      await walkTo(page, 200, 'KeyD');
      await page.keyboard.down('KeyL');
      continue;
    }
    await page.keyboard.up('KeyL');
    await page.clock.runFor(20);
    await page.keyboard.down('KeyS');
    await page.keyboard.press('KeyJ');
    await page.keyboard.up('KeyS');
    await page.clock.runFor(220);
    await page.keyboard.down('KeyL');
    await page.clock.runFor(80);
  }
  await page.keyboard.up('KeyL');
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  await expect(arena(page)).toHaveAttribute('data-ending-reason', 'ko');

  // The airborne fall: the dedicated falling cel draws while the body flies
  // and rides the exact model elevation — no extra travel, no pinned floor pose.
  // The capture waits for the clear part of the arc so the attacker's body does
  // not cover the drawn cel.
  let airborne = false, apex = 0;
  for (let i = 0; i < 200 && await attr(page, 'phase') === 'ending'; i++) {
    const y = Number(await attr(page, 'worker-y'));
    if (y > 0 && await attr(page, 'worker-pose') === '9') {
      airborne = true;
      if (y > apex) {
        apex = y;
        await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'slider-fall-airborne-1366x768-ru.png') });
      }
    }
    if (y === 0 && airborne) break;
    await page.clock.runFor(20);
  }
  expect(airborne, 'the KO launch leaves the ground with the falling cel').toBe(true);
  expect(apex, 'the model carries its real elevation').toBeGreaterThan(0);

  // The grounded pose settles exactly on the floor and holds through ko → fade,
  // near the boundary the pressure carried the body to: the wall-side case.
  let grounded = false;
  for (let i = 0; i < 600 && await attr(page, 'phase') !== 'win'; i++) {
    if (!grounded && Number(await attr(page, 'worker-y')) === 0 && await attr(page, 'worker-pose') === '10') {
      grounded = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'slider-grounded-near-wall-1366x768-ru.png') });
    }
    await page.clock.runFor(30);
  }
  expect(grounded, 'the grounded pose settles on the floor').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  expect(await hpNow(page)).toBe(0);
  expect(errors).toEqual([]);
});

test('the decoded runtime images match the pinned handoff sources', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas decode evidence on the desktop project');
  test.setTimeout(60_000);
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-base-kit-v2/runtime-assets.json', import.meta.url), 'utf8')) as
    Array<{ id: string; bbox: number[] }>;
  await page.goto(`${origin}/fight.html`);
  const result = await page.evaluate(async () => {
    const load = (index: number): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`failed to load slider-${index}`));
      image.src = `art/fight/slider-${index}.webp`;
    });
    const out: Array<{ index: number; width: number; height: number; bbox: number[] }> = [];
    for (let index = 0; index < 11; index++) {
      const image = await load(index);
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      // The same non-zero-alpha convention the pinned handoff's PIL measurement
      // used for the ledger bounds (exclusive right and bottom).
      let left = canvas.width, top = canvas.height, right = 0, bottom = 0;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          if (data[(y * canvas.width + x) * 4 + 3]! === 0) continue;
          if (x < left) left = x;
          if (y < top) top = y;
          if (x > right) right = x;
          if (y > bottom) bottom = y;
        }
      }
      out.push({ index, width: image.naturalWidth, height: image.naturalHeight, bbox: [left, top, right + 1, bottom + 1] });
    }
    return out;
  });
  for (const entry of result) {
    const record = ledger[entry.index]!;
    expect(entry.width, `${record.id} keeps the registered size`).toBeGreaterThan(0);
    expect(entry.bbox, `${record.id} keeps the registered silhouette bounds`).toEqual(record.bbox);
  }
});

test('the Animation Viewer stages the staged identity through the selector and a direct link', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer route on the desktop project');
  test.setTimeout(60_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/animations.html`);
  const options = await page.locator('#viewer-char option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(options, 'the viewer selector derives from the registry').toContain('slider');
  await page.locator('#viewer-char').selectOption('slider');

  // The direct link restores the staged identity and its idle scene.
  await page.goto(`${origin}/animations.html?char=slider&id=idle`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'slider:idle');
  await expect(frame).toHaveAttribute('data-sprite', /slider-\d/);
  // The scene draws the staged pair on the viewer canvas; the capture settles
  // one playback beat so the composited canvas, not the loader frame, is saved.
  await page.waitForTimeout(400);
  await expect(frame).toHaveAttribute('data-sprite', /slider-\d/);
  await frame.screenshot({ path: path.join(shots, 'slider-viewer-idle-1366x768-ru.png') });
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes.length, 'the staged kit offers its base scenes').toBeGreaterThan(1);
  expect(errors).toEqual([]);
});

test('the Lighting lab stages the registry lineup with the staged identity', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'lab route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // A compatible staged lineup keeps the authored scenario; a staged actor
  // that cannot run the jabs falls back to the idle with the explanation.
  await page.clock.install({ time: new Date('2026-11-29T12:00:00Z') });
  await page.goto('./lighting-lab.html');
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.evaluate(() => (window as unknown as { lightingLab: { pause(): void } }).lightingLab.pause());
  const now = await page.evaluate(() => Date.now());
  try {
    await page.clock.pauseAt(new Date(now + 400));
  } catch {
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 400));
  }
  await openLabPanel(page);
  await page.locator('#lineup-p2').selectOption('slider');
  await page.locator('#scenario').selectOption('walk');
  await expect(page.locator('#scenario')).toHaveValue('walk');
  await expect(page.locator('#lineup-note')).toBeHidden();
  await page.evaluate(() => (window as unknown as { lightingLab: { render(): void } }).lightingLab.render());
  for (const pane of ['#baseline', '#lit']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'slider');
  }
  await page.locator('#lineup-p1').selectOption('slider');
  await page.locator('#scenario').selectOption('jabs');
  await expect(page.locator('#scenario')).toHaveValue('idle');
  await expect(page.locator('#lineup-note')).toBeVisible();
  await expect(page.locator('#lineup-note')).toContainText('НЕФОРМАЛ');
  await page.evaluate(() => (window as unknown as { lightingLab: { render(): void } }).lightingLab.render());
  for (const pane of ['#baseline', '#lit']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p1', 'slider');
  }
  expect(errors).toEqual([]);
});

test('the Camera lab stages the registry lineup with the staged identity', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'lab route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T10:00:00Z') });
  await page.goto('./camera-lab.html');
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.clock.pauseAt(new Date('2026-11-29T10:10:00Z'));
  await page.clock.runFor(200);
  await openLabPanel(page);
  await page.locator('#lineup-p1').selectOption('slider');
  await page.clock.runFor(40);
  for (const pane of ['#baseline', '#camera']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p1', 'slider');
  }
  expect(errors).toEqual([]);
});

test('the Get-up lab stages the registry lineup with the staged identity', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'lab route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T10:00:00Z') });
  await page.goto('./getup-lab.html');
  await expect(page.locator('#experiment')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.clock.pauseAt(new Date('2026-11-29T10:10:00Z'));
  await page.clock.runFor(200);
  await openLabPanel(page);
  await page.locator('#scenario').selectOption('wake');
  await page.locator('#lineup-p2').selectOption('slider');
  for (const pane of ['#baseline', '#experiment']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'slider');
  }
  expect(errors).toEqual([]);
});

test('the public pickers offer the released Slider in Versus and Free Practice', async ({ page }, info) => {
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
  await expect(cards, 'the public versus roster offers the released fighters').toHaveCount(7);
  await expect(page.locator('#versus-card-slider')).toHaveCount(1);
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

test('the Story Underpass enters with the released Slider opponent', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'story host route on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-18T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-18T09:00:00Z'));
  await page.goto(`${devBase}/tests/fixtures/slider-underpass.html`);
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  const stage = await page.evaluate(() => {
    const api = (window as unknown as { sliderUnderpass: { stage: () => { id: string; character: string | null; arena: string | null; temporary: boolean } } }).sliderUnderpass;
    return api.stage();
  });
  expect(stage, 'the shipped route stages the released Slider (#943)').toEqual({
    id: 'slider', character: 'slider', arena: 'underpass', temporary: false,
  });
  await expect(page.locator('.worker-hud strong')).toHaveText('НЕФОРМАЛ');
  await expect(page.locator('#arena')).toHaveAttribute('data-arena', 'underpass');
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'slider');
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').screenshot({ path: path.join(releaseShots, 'after-story-slider-underpass-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the Story Underpass CPU opens its offense with Underfoot against a walk-in', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'story host route on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-18T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-18T09:00:00Z'));
  await page.goto(`${devBase}/tests/fixtures/slider-underpass.html`);
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
  const read = (): Promise<{ player: number; worker: number; action: string }> => page.evaluate(() => {
    const api = (window as unknown as { sliderUnderpass: { arenaData: (name: string) => string } }).sliderUnderpass;
    return {
      player: Number(api.arenaData('player-x')),
      worker: Number(api.arenaData('worker-x')),
      action: api.arenaData('worker-action'),
    };
  });
  const first = await read();
  const key = first.worker > first.player ? 'KeyD' : 'KeyA';
  // The human walks in from the staged spawn gap; the production policy
  // claims the grounded approach with its first offensive choice (#1006).
  await page.keyboard.down(key);
  let started = false;
  for (let i = 0; i < 400 && !started; i++) {
    await page.clock.runFor(30);
    started = (await read()).action === 'sliderKneeSlide';
  }
  await page.keyboard.up(key);
  expect(started, 'the Underpass CPU opens the walk-in with Underfoot, not the jab variety').toBe(true);
  expect(errors).toEqual([]);
});
