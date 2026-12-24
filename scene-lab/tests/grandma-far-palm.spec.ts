import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The far-hand light palm on the real DEV surfaces (#1028): the stand stages
 * Grandma in either seat, the plain neutral Light press starts the registered
 * palm by keyboard — including a remapped key — and the real training dummy
 * witnesses a clean hit, a held standing guard and a far whiff at the gameplay
 * camera. The palms repeat while the near-hand sibling (#1027) is not granted,
 * the crouched Light press answers only with the low palm (#1032), Retry
 * carries no stale action or duplicate
 * damage, the stand's move list names the palm with its Light command, and the
 * Animation Viewer lists the exact scene. Public pickers, the Story queue and
 * CPU selection stay their own tasks (#1020, #1026).
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1028');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, light: string[] = ['KeyJ']): Promise<void> => page.addInitScript(({ light }) => {
  localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
    controls: { keyboard: { p1: { light } } },
  }));
}, { light }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, light: string[] = ['KeyJ']): Promise<void> {
  await settings(page, light);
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

/** Enables the stand's training mode (a separate training fight) with the dummy mode applied live. */
async function setDummy(page: Page, value: 'idle' | 'guard'): Promise<void> {
  const apply = (): Promise<void> => page.locator('#training-dummy').evaluate((select, value) => {
    const element = select as HTMLSelectElement;
    element.value = value;
    element.dispatchEvent(new Event('change'));
  }, value);
  const checked = await page.locator('#training-mode').isChecked();
  if (checked) {
    await apply();
  } else {
    // The mode's own reset applies the select's current value.
    await page.locator('#training-dummy').evaluate((select, value) => { (select as HTMLSelectElement).value = value; }, value);
    await page.locator('#training-mode').check();
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await arena(page).focus();
  }
  await page.clock.runFor(120);
}

async function walkTo(page: Page, key: string, stop: number, closer = true): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 600 && (closer ? await gap(page) > stop : await gap(page) < stop); i++) await page.clock.runFor(40);
  await page.keyboard.up(key);
  await page.clock.runFor(200);
}

async function tapLight(page: Page, code = 'KeyJ'): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(30);
  await page.keyboard.up(code);
}

/** Retreats past the calibrated near palm's hit reach so the spent near slot whiffs; the following walk returns to close range. */
async function retreatPastNear(page: Page): Promise<void> {
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 200 && await gap(page) < 235; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(150);
  expect(await gap(page), 'the stance sits past the calibrated near palm reach').toBeGreaterThan(230);
}

/** Taps the Light key until the far palm takes the press; the shared alternation hands the odd slots to the near palm. */
async function tapFar(page: Page, code = 'KeyJ'): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    await tapLight(page, code);
    for (let i = 0; i < 20; i++) {
      const action = await attr(page, 'player-action');
      if (action === 'grandmaFarPalm') return;
      if (action !== '') break;
      await page.clock.runFor(20);
    }
    await actionBecomes(page, 'player', null);
    await page.clock.runFor(150);
  }
  throw new Error('the far palm never took a press');
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(20);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 120 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string): Promise<void> {
  for (let i = 0; i < 90; i++) {
    if (await attr(page, `${seat}-cel`) === phase) {
      await page.locator('.arena-shell').screenshot({ path: path.join(shots, name) });
      return;
    }
    await page.clock.runFor(6);
  }
  throw new Error(`the ${phase} cel never showed for the shot ${name}`);
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the plain Light press lands the palm on the standing dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 160);
  expect(await gap(page), 'the walk stops inside the palm reach').toBeLessThan(180);

  const hp0 = await hpNow(page, 'worker');
  // The shared alternation hands the first press of a fresh round to the near
  // palm: it spends that slot from the far-only band, where the near palm
  // whiffs harmlessly and the far palm answers the next press alone.
  await retreatPastNear(page);
  await tapLight(page);
  await actionBecomes(page, 'player', 'grandmaNearPalm');
  await actionBecomes(page, 'player', null);
  expect(await hpNow(page, 'worker'), 'the spent near slot whiffs from the far band').toBe(hp0);
  await walkTo(page, 'KeyD', 160);
  await tapFar(page);
  await actionBecomes(page, 'player', 'grandmaFarPalm');
  await celShot(page, 'player', 'active', 'far-palm-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-contacts'), 'the clean hit resolves the contact').toContain('0');
  for (let i = 0; i < 120 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the palm completes into the idle').toBe('');
  expect(await hpNow(page, 'worker'), 'the clean hit takes exactly the light damage').toBe(hp0 - 9);
  expect(errors).toEqual([]);
});

test('the mirrored seat answers the shared Light route in the viewer and mirrors the palm', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // The stand is a solo page and binds the p1 device profile only, so the
  // mirrored seat's real-model run happens in the Animation Viewer: the scene
  // drives the seated actor through the semantic Light command, the shared
  // command and ability gates and the same registered clip. The whiff outcome
  // keeps the target clear of the mirrored silhouette.
  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaFarPalm&out=whiff`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', /^grandma:grandmaFarPalm/);
  // Scrub to the contact cel: the range input pauses the playback and redraws that exact frame.
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  const contactStep = Math.round(0.07 / (1 / 120)) + 4;
  await page.locator('#viewer-range').evaluate((range, percent) => {
    const input = range as HTMLInputElement;
    input.value = String(percent);
    input.dispatchEvent(new Event('input'));
  }, Math.round((contactStep / total) * 100));
  await expect(frame).toHaveAttribute('data-sprite', 'grandmaFarPalm-1');
  await expect(frame).toHaveAttribute('data-step', String(contactStep));
  await frame.screenshot({ path: path.join(shots, 'far-palm-mirrored-viewer-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the held standing guard holds the palm without health damage, and a far press whiffs', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 160);
  const hp0 = await hpNow(page, 'worker');
  await tapFar(page);
  await actionBecomes(page, 'player', 'grandmaFarPalm');
  for (let i = 0; i < 120 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the held guard keeps the health').toBe(hp0);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'far-palm-block-p1-1366x768-ru.png') });

  await setDummy(page, 'idle');
  await page.clock.runFor(600);
  // Retreat beyond the palm reach before the whiff press.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 260; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the palm reach').toBeGreaterThan(250);
  const farHp = await hpNow(page, 'worker');
  await tapFar(page);
  await actionBecomes(page, 'player', 'grandmaFarPalm');
  await celShot(page, 'player', 'active', 'far-palm-pose-p1-1366x768-ru.png');
  for (let i = 0; i < 120 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  expect(await attr(page, 'player-action'), 'the whiff completes its ordinary recovery').toBe('');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'far-palm-whiff-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the installed palm repeats, the crouched press takes only the low palm and the remapped key answers', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 160);
  // The crouch-held press answers only with the low palm, never a standing one (#1032).
  await page.keyboard.down('KeyS');
  await tapLight(page);
  await actionBecomes(page, 'player', 'grandmaLowPalm');
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  // The low palm never spends the alternation: the shared alternation hands
  // the next two presses to the near and the far palm.
  await tapLight(page);
  await actionBecomes(page, 'player', 'grandmaNearPalm');
  await actionBecomes(page, 'player', null);
  await page.clock.runFor(200);
  await tapFar(page);
  await actionBecomes(page, 'player', 'grandmaFarPalm');
  for (let i = 0; i < 120 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(['0', '1'], 'the repeats settle back into the idle stance').toContain(await attr(page, 'player-pose'));
  expect(errors).toEqual([]);
});

test('the remapped Light key starts the palm and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' }, ['KeyI']);
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 160);
  const hp0 = await hpNow(page, 'worker');
  await tapLight(page, 'KeyJ');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await retreatPastNear(page);
  await tapLight(page, 'KeyI');
  await actionBecomes(page, 'player', 'grandmaNearPalm');
  await actionBecomes(page, 'player', null);
  expect(await hpNow(page, 'worker'), 'the remapped near press whiffs from the far band').toBe(hp0);
  await walkTo(page, 'KeyD', 160);
  await tapFar(page, 'KeyI');
  await actionBecomes(page, 'player', 'grandmaFarPalm');
  for (let i = 0; i < 120 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the remapped press lands the same palm').toBe(hp0 - 9);
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the palm exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 160);
  await retreatPastNear(page);
  await tapLight(page);
  await actionBecomes(page, 'player', 'grandmaNearPalm');
  await actionBecomes(page, 'player', null);
  await walkTo(page, 'KeyD', 160);
  await tapFar(page);
  await actionBecomes(page, 'player', 'grandmaFarPalm');
  for (let i = 0; i < 120 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker')).toBe(200 - 9);

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 160);
  await retreatPastNear(page);
  await tapLight(page);
  await actionBecomes(page, 'player', 'grandmaNearPalm');
  await actionBecomes(page, 'player', null);
  await walkTo(page, 'KeyD', 160);
  await tapFar(page);
  await actionBecomes(page, 'player', 'grandmaFarPalm');
  for (let i = 0; i < 120 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the retry lands the palm exactly once').toBe(200 - 9);
  expect(errors).toEqual([]);
});

test('the stand move list names the palm with its Light command and the viewer lists the scene', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  const palmRow = guide.locator('.guide-item').filter({ hasText: 'Я сказала' });
  await expect(palmRow).toHaveCount(1);
  await expect(palmRow).toContainText('J');
  await page.keyboard.press('Escape');
  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();

  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaFarPalm`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', /^grandma:grandmaFarPalm/);
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer lists the far palm scene').toContain('grandmaFarPalm');
  await page.waitForTimeout(300);
  await frame.screenshot({ path: path.join(shots, 'far-palm-viewer-1366x768-ru.png') });
  expect(errors).toEqual([]);
});
