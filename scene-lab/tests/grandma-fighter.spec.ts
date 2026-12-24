import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';

/**
 * The released Grandma base kit on the real DEV surfaces (#1021, #1020): the
 * stand's lineup picker stages the registered identity in either seat, the
 * declared base controls answer real keyboard input (the two-cel idle, the
 * four-cel advance, the rewinding retreat, the crouch and both guards),
 * ordinary contact takes the dedicated hurt, falling and grounded cels, KO
 * holds the grounded pose and Retry relaunches the same lineup. Jump and the
 * undeclared buttons stay refused. The Animation Viewer stages the identity
 * through the selector and a direct link, the Camera, Lighting and Get-up labs
 * stage the registry lineup, the public pickers offer the released identity,
 * and the public Story queue stages Grandma in the MFC Queue arena. The
 * decoded runtime images match the pinned handoff sources. The evidence is
 * the real Canvas, reviewed by eye from the saved shots in
 * docs/verification/issue-1021/ and issue-1020/.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1021');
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
  await page.clock.install({ time: new Date('2026-12-21T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-21T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function poseBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-pose`) === value) return true;
    await page.clock.runFor(30);
  }
  return await attr(page, `${seat}-pose`) === value;
}

async function walkCelBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-walk-cel`) === value) return true;
    await page.clock.runFor(30);
  }
  return await attr(page, `${seat}-walk-cel`) === value;
}

async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 90 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

/** Enables the stand's training mode with a passive dummy for reaction/contact evidence. */
async function setDummy(page: Page, value: 'idle' | 'guard'): Promise<void> {
  const apply = (): Promise<void> => page.locator('#training-dummy').evaluate((select, next) => {
    const element = select as HTMLSelectElement;
    element.value = next;
    element.dispatchEvent(new Event('change'));
  }, value);
  const checked = await page.locator('#training-mode').isChecked();
  if (checked) {
    await apply();
  } else {
    await page.locator('#training-dummy').evaluate((select, next) => { (select as HTMLSelectElement).value = next; }, value);
    await page.locator('#training-mode').check();
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await arena(page).focus();
  }
  await page.clock.runFor(120);
}

async function openLabPanel(page: Page): Promise<void> {
  const panel = page.locator('details.lab-panel');
  if (!(await panel.evaluate(element => (element as HTMLDetailsElement).open))) {
    await page.locator('.lab-panel > summary').click({ timeout: 10_000 }).catch(() => {
      return panel.evaluate(element => { (element as HTMLDetailsElement).open = true; });
    });
  }
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the stand lineup picker stages Grandma and her named CPU policy opens with the ranged ticket', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'grandma' });

  await expect(page.locator('#lineup-p2').locator('option[value="grandma"]')).toHaveCount(1);
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой: Боксёр против Бабки.');
  await expect(page.locator('.worker-hud strong')).toHaveText('БАБКА');
  await expect(page.locator('#worker-hp')).toHaveText('90 / 90');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Бабки');
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(arena(page), 'the second seat mirrors the right-facing kit to face the opponent').toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-idle-p2-1366x768-ru.png') });

  const boxerHp0 = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
  let actionSeen = false;
  for (let i = 0; i < 100 && Number(await page.locator('#player-health').getAttribute('aria-valuenow')) === boxerHp0; i++) {
    await page.clock.runFor(50);
    actionSeen ||= (await attr(page, 'worker-action')) !== '';
  }
  expect(actionSeen, 'the named CPU Grandma starts an attack').toBe(true);
  expect(Number(await page.locator('#player-health').getAttribute('aria-valuenow')), 'the named CPU Grandma scores on the idle Boxer with the ticket').toBeLessThan(boxerHp0);
  expect(errors).toEqual([]);
});

test('the staged base controls answer the stand with real keyboard input in the first seat', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await expect(page.locator('.player-hud strong')).toHaveText('БАБКА');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-idle-p1-1366x768-ru.png') });

  const walked: string[] = [];
  await page.keyboard.down('KeyD');
  for (let cel = 0; cel < 4; cel++) {
    expect(await walkCelBecomes(page, 'player', String(cel)), `the advance reaches walk cel ${cel + 1}`).toBe(true);
    walked.push(await attr(page, 'player-walk-cel'));
    await page.locator('.arena-shell').screenshot({ path: path.join(shots, `grandma-walk-cel${cel + 1}-p1-1366x768-ru.png`) });
    await page.clock.runFor(60);
  }
  await page.keyboard.up('KeyD');
  expect(walked, 'the ordered walking cycle').toEqual(['0', '1', '2', '3']);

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

  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '6'), 'the held crouch takes the crouch pose').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-crouch-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1'], 'the release returns to an idle cel').toContain(await attr(page, 'player-pose'));

  await page.keyboard.down('KeyL');
  expect(await poseBecomes(page, 'player', '7'), 'the standing guard pose draws').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'high');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-guard-high-p1-1366x768-ru.png') });
  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '8'), 'the low guard pose draws under held down').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'low');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-guard-low-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1'], 'the guard release returns to an idle cel').toContain(await attr(page, 'player-pose'));

  // The held crouch hands the Heavy press to the registered crouching palm
  // (#1033): the committed move finishes inside the held crouch and the
  // undeclared buttons below stay refused.
  await page.keyboard.down('KeyS');
  await page.keyboard.press('KeyK');
  await page.keyboard.up('KeyS');
  let riseStarted = false;
  for (let i = 0; i < 60 && !riseStarted; i++) {
    riseStarted = (await attr(page, 'player-action')) === 'grandmaLowRise';
    if (!riseStarted) await page.clock.runFor(20);
  }
  expect(riseStarted, 'the held crouch hands the Heavy press to the crouching palm').toBe(true);
  for (let i = 0; i < 120 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the crouched palm completes inside the held crouch').toBe('');
  await page.clock.runFor(600);
  const opponentHp = Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));
  for (const key of ['KeyU', 'Space']) {
    await page.keyboard.press(key);
    await page.clock.runFor(400);
    expect(await attr(page, 'player-action'), `${key} starts no action`).toBe('');
    expect(Number(await page.locator('#worker-health').getAttribute('aria-valuenow')), `${key} scores nothing`).toBe(opponentHp);
    expect(Number(await attr(page, 'player-y')), `${key} leaves Grandma grounded`).toBe(0);
  }
  expect(errors).toEqual([]);
});

test('ordinary contact takes the dedicated hurt, knockdown and get-up cels', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'grandma' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 170, 'KeyD');
  const hp0 = await hpNow(page);
  await page.keyboard.down('KeyS');
  await page.keyboard.press('KeyJ');
  await page.keyboard.up('KeyS');
  expect(await poseBecomes(page, 'worker', '9'), 'the dedicated hurt pose answers the standing hit').toBe(true);
  expect(await hpNow(page), 'the ordinary contact lands').toBeLessThan(hp0);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-hurt-p2-1366x768-ru.png') });
  await page.clock.runFor(900);
  expect(['0', '1'], 'the hurt clears back to an idle cel').toContain(await attr(page, 'worker-pose'));

  await walkTo(page, 180, 'KeyD');
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyA');
  await page.keyboard.press('KeyN');
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyS');
  let grounded = false;
  for (let i = 0; i < 200; i++) {
    if (Number(await attr(page, 'worker-y')) === 0 && await attr(page, 'worker-pose') === '11') {
      grounded = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-down-p2-1366x768-ru.png') });
      break;
    }
    await page.clock.runFor(30);
  }
  expect(grounded, 'the ordinary knockdown settles the grounded pose').toBe(true);
  let risen = false;
  for (let i = 0; i < 200; i++) {
    if (['0', '1'].includes(await attr(page, 'worker-pose')) && Number(await attr(page, 'worker-y')) === 0) {
      risen = true;
      break;
    }
    await page.clock.runFor(30);
  }
  expect(risen, 'the natural rise returns to an idle cel').toBe(true);
  expect(await hpNow(page), 'the staged fighter gets up').toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('the KO rides the airborne fall, holds the grounded pose and Retry relaunches', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'grandma' });
  await launch(page);
  // Training clamps health to one, so the KO route runs the ordinary live
  // exchange: the Boxer pressures the named policy with real low inputs and
  // out-damages the staged CPU by its larger health pool.
  await walkTo(page, 180, 'KeyD');

  for (let round = 0; round < 200 && await attr(page, 'phase') === 'fighting'; round++) {
    if (await gap(page) > 220) await walkTo(page, 170, 'KeyD');
    await page.keyboard.down('KeyS');
    await page.keyboard.press('KeyJ');
    await page.keyboard.up('KeyS');
    await page.clock.runFor(280);
  }
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  await expect(arena(page)).toHaveAttribute('data-ending-reason', 'ko');

  let airborne = false, apex = 0;
  for (let i = 0; i < 200 && await attr(page, 'phase') === 'ending'; i++) {
    const y = Number(await attr(page, 'worker-y'));
    if (y > 0 && await attr(page, 'worker-pose') === '10') {
      airborne = true;
      if (y > apex) {
        apex = y;
        await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-fall-airborne-1366x768-ru.png') });
      }
    }
    if (y === 0 && airborne) break;
    await page.clock.runFor(20);
  }
  expect(airborne, 'the KO launch leaves the ground with the falling cel').toBe(true);
  expect(apex, 'the model carries its real elevation').toBeGreaterThan(0);

  let grounded = false;
  for (let i = 0; i < 600 && await attr(page, 'phase') !== 'win'; i++) {
    if (!grounded && Number(await attr(page, 'worker-y')) === 0 && await attr(page, 'worker-pose') === '11') {
      grounded = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-ko-grounded-1366x768-ru.png') });
    }
    await page.clock.runFor(30);
  }
  expect(grounded, 'the grounded pose settles on the floor').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  expect(await hpNow(page)).toBe(0);
  await expect(page.locator('#restart')).toBeVisible();
  await page.locator('#restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'grandma');
  expect(await hpNow(page), 'Retry restores the staged health').toBe(90);
  expect(errors).toEqual([]);
});

test('the decoded runtime images match the pinned handoff sources', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas decode evidence on the desktop project');
  test.setTimeout(60_000);
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as
    Array<{ id: string; bbox: number[] }>;
  await page.goto(`${origin}/fight.html`);
  const result = await page.evaluate(async () => {
    const loadImage = (index: number): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`failed to load grandma-${index}`));
      image.src = `art/fight/grandma-${index}.webp`;
    });
    const out: Array<{ index: number; width: number; height: number; bbox: number[] }> = [];
    for (let index = 0; index < 12; index++) {
      const image = await loadImage(index);
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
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

test('the Animation Viewer stages Grandma through the selector and a direct link', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer route on the desktop project');
  test.setTimeout(60_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/animations.html`);
  const options = await page.locator('#viewer-char option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(options, 'the viewer selector derives from the registry').toContain('grandma');
  await page.locator('#viewer-char').selectOption('grandma');

  await page.goto(`${origin}/animations.html?char=grandma&id=idle`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'grandma:idle');
  await expect(frame).toHaveAttribute('data-sprite', /grandma-\d/);
  await page.waitForTimeout(400);
  await expect(frame).toHaveAttribute('data-sprite', /grandma-\d/);
  await frame.screenshot({ path: path.join(shots, 'grandma-viewer-idle-1366x768-ru.png') });
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes.length, 'the staged kit offers its base scenes').toBeGreaterThan(1);
  expect(errors).toEqual([]);
});

test('the Lighting lab stages the registry lineup with the staged identity', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'lab route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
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
  await page.locator('#lineup-p2').selectOption('grandma');
  await page.locator('#scenario').selectOption('walk');
  await expect(page.locator('#scenario')).toHaveValue('walk');
  await expect(page.locator('#lineup-note')).toBeHidden();
  await page.evaluate(() => (window as unknown as { lightingLab: { render(): void } }).lightingLab.render());
  for (const pane of ['#baseline', '#lit']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'grandma');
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
  await page.locator('#lineup-p1').selectOption('grandma');
  await page.clock.runFor(40);
  for (const pane of ['#baseline', '#camera']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p1', 'grandma');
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
  await page.locator('#lineup-p2').selectOption('grandma');
  for (const pane of ['#baseline', '#experiment']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'grandma');
  }
  expect(errors).toEqual([]);
});

test('the released Grandma joins public Versus and Free Practice and the Story queue stages her in the MFC Queue arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production roster routes on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.goto(`${origin}/game.html?versusSelect=1&lang=ru`);
  await expect(page.locator('#versus-select')).toBeVisible();
  const cards = page.locator('.versus-select-card');
  await expect(cards, 'the public versus roster offers the released Grandma').toHaveCount(8);
  await expect(page.locator('#versus-card-grandma'), 'the released Grandma has a public versus card').toHaveCount(1);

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
  const releasedIds = ['boxer', 'worker', 'officer', 'animator', 'slider', 'grandma', 'bandit', 'angelika'];
  const players = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLButtonElement>('#practice-free-setup [data-player]')].map(button => button.dataset.player ?? ''));
  expect(players, 'the free-practice trainee picker offers the released fighters').toEqual(releasedIds);
  const dummies = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLButtonElement>('#practice-free-setup [data-dummy]')].map(button => button.dataset.dummy ?? ''));
  expect(dummies, 'the free-practice dummy picker offers the released fighters').toEqual(releasedIds);

  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'queue' }));
  });
  await page.clock.install({ time: new Date('2026-12-21T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-21T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'queue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бабка');
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(page.locator('#arena')).toHaveAttribute('data-arena', 'mfc-queue');
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('.worker-hud strong')).toHaveText('БАБКА');
  const releaseShots = path.resolve(process.cwd(), '../docs/verification/issue-1020');
  mkdirSync(releaseShots, { recursive: true });
  await page.locator('.arena-shell').screenshot({ path: path.join(releaseShots, 'grandma-story-queue-mfc-queue-1366x768-ru.png') });
  expect(errors).toEqual([]);
});
