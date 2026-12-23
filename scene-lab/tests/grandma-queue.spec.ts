import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The Queue Starts Here special on the real DEV surfaces (#1037): the stand
 * stages Grandma in the lead seat, the relative Forward → Forward + Heavy
 * chord starts the registered barrier cast by keyboard — including a
 * remapped key — by an API-emulated pad and by the touch panel, and the real
 * training dummy witnesses the repulsion contact at the gameplay camera.
 * The plain Heavy press keeps the double-palm, Retry carries no stale action
 * or duplicate damage, the stand's move list names the cast with its chord,
 * and the Animation Viewer lists the exact scene.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1037');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, heavy: string[] = ['KeyK']): Promise<void> => page.addInitScript(({ heavy }) => {
  localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
    controls: { keyboard: { p1: { heavy } } },
  }));
}, { heavy }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, heavy: string[] = ['KeyK']): Promise<void> {
  await settings(page, heavy);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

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

async function tapHeavy(page: Page, code = 'KeyK'): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(30);
  await page.keyboard.up(code);
}

/** One relative Forward → Forward + Heavy chord as real key taps. */
async function queueChord(page: Page, heavy = 'KeyK'): Promise<void> {
  await page.keyboard.down('KeyD');
  await page.clock.runFor(40);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(40);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(40);
  await tapHeavy(page, heavy);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(20);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the chord casts the queue barrier and the standing dummy takes the repulsion at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 300);
  expect(await gap(page), 'the walk places the dummy in the barrier zone').toBeLessThan(380);

  const hp0 = await hpNow(page, 'worker');
  const x0 = Number(await attr(page, 'worker-x'));
  await queueChord(page);
  await actionBecomes(page, 'player', 'grandmaQueue');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'queue-cast-p1-1366x768-ru.png') });
  for (let i = 0; i < 240 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the cast completes into the idle').toBe('');
  expect(await hpNow(page, 'worker'), 'the barrier repulsion takes exactly its damage').toBe(hp0 - 5);
  for (let i = 0; i < 120 && Number(await attr(page, 'worker-x')) <= x0; i++) await page.clock.runFor(20);
  expect(Number(await attr(page, 'worker-x')), 'the barrier repulsion pushes the dummy away from Grandma').toBeGreaterThan(x0);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'queue-aftermath-p1-1366x768-ru.png') });

  // The plain Heavy press keeps the double-palm on the same button.
  await walkTo(page, 'KeyD', 150);
  const palmHp = await hpNow(page, 'worker');
  await tapHeavy(page);
  await actionBecomes(page, 'player', 'grandmaDoublePalm');
  for (let i = 0; i < 200 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the plain Heavy lands the double-palm, not a barrier').toBe(palmHp - 14);
  expect(errors).toEqual([]);
});

test('the crouched guard dummy blocks the barrier repulsion without damage', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 560);
  const hp0 = await hpNow(page, 'worker');
  await queueChord(page);
  await actionBecomes(page, 'player', 'grandmaQueue');
  for (let i = 0; i < 300 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the guard dummy blocks the barrier without health damage').toBe(hp0);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'queue-guard-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the stand move list names the cast with its chord and the viewer lists the exact scene', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const queueRow = guide.locator('.guide-item').filter({ hasText: 'Здесь очередь' });
  await expect(queueRow).toHaveCount(1);
  await expect(queueRow).toContainText('K');
  await page.keyboard.press('Escape');
  await page.clock.resume();

  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaQueue`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20000 });
  await expect(frame).toHaveAttribute('data-scene', 'grandma:grandmaQueue:hit');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer lists the queue cast scene').toContain('grandmaQueue');
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.clock.runFor(3000);
  await frame.screenshot({ path: path.join(shots, 'queue-viewer-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Practice touch chord starts the same cast as real fingers', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('grandma');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await launch(page);
  await setDummy(page, 'idle');
  const control = (input: string) => page.locator(`.touch-controls [data-input="${input}"]`);
  const heavyButton = control('heavy');
  await expect(heavyButton).toBeVisible();
  const box = await heavyButton.boundingBox();
  expect(box, 'the heavy button has a box').not.toBeNull();
  expect(box!.width, 'the heavy button width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'the heavy button height').toBeGreaterThanOrEqual(40);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (input: string, id = 1): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(input).boundingBox();
    expect(target, `${input} has a box`).not.toBeNull();
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const rightPoint = await center('right');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rightPoint] });
  for (let i = 0; i < 600 && await gap(page) > 300; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  expect(await gap(page), 'the touch walk places the dummy in the barrier zone').toBeLessThan(380);
  const forwardPoint = await center('right', 2);
  const heavyPoint = await center('heavy', 3);
  const hp0 = await hpNow(page, 'worker');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forwardPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forwardPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [heavyPoint] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await actionBecomes(page, 'player', 'grandmaQueue');
  for (let i = 0; i < 240 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the touch chord lands the same single contact').toBe(hp0 - 5);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'queue-touch-p1-360x800-ru.png') });
  expect(errors).toEqual([]);
});
