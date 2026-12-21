import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The standing heavy double-palm «Я занимала» on the real DEV surfaces (#1029):
 * real keyboard Heavy presses on the fight stand start the registered clip at
 * the gameplay camera, the pose clock replays open → contact → recoil →
 * return → idle, a close palm pair scores exactly one heavy contact and a far
 * pair whiffs, the Retry boundary relaunches without a stale action or
 * duplicate damage, and the Animation Viewer stages the same registration
 * mirrored to face left on the worker-family seat. The public pickers stay
 * closed until #1020. The evidence is the real Canvas, reviewed by eye against
 * the pinned frame sheet handoff/fighters/grandma/attacks-v1/audit/double-palm.jpg
 * from the saved shots in docs/verification/issue-1029/.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1029');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs(await num(page, 'worker-x') - await num(page, 'player-x'));
const workerHp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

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
    await page.clock.runFor(20);
  }
  return await attr(page, `${seat}-pose`) === value;
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 200 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(25);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 120 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

/** Walks into palm range and taps Heavy on the way until one heavy contact lands; the direction and the CPU seat's drift re-read on every press. */
async function landPalm(page: Page): Promise<void> {
  const hp0 = await workerHp(page);
  for (let attempt = 0; attempt < 60; attempt++) {
    const toward = await num(page, 'worker-x') > await num(page, 'player-x') ? 'KeyD' : 'KeyA';
    const gapNow = await gap(page);
    if (gapNow > 165) {
      await page.keyboard.down(toward);
      await page.clock.runFor(90);
      await page.keyboard.up(toward);
      continue;
    }
    await page.keyboard.press('KeyK');
    await page.clock.runFor(80);
    if (await attr(page, 'player-action') === 'grandmaDoublePalm') {
      await actionClears(page, 'player');
      if (await workerHp(page) < hp0) return;
      await page.clock.runFor(700);
    }
  }
  throw new Error('the double palm never landed its contact');
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the plain standing Heavy plays the registered double palm on the first seat with a real key press', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');

  // Far range: the double palm starts and whiffs cleanly.
  await walkTo(page, 420, 'KeyD');
  await page.keyboard.press('KeyK');
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'grandmaDoublePalm');
  expect(await poseBecomes(page, 'player', '1'), 'the open preparation draws').toBe(true);
  expect(await poseBecomes(page, 'player', '2'), 'the together-opening palm pair draws').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-double-palm-whiff-contact-p1-1366x768-ru.png') });
  expect(await poseBecomes(page, 'player', '1'), 'the return replays the open').toBe(true);
  expect(await poseBecomes(page, 'player', '0'), 'the move settles back into the idle stance').toBe(true);
  await actionClears(page, 'player');
  const hpAfterWhiff = await workerHp(page);

  // Close range: the same key scores exactly one heavy contact.
  await walkTo(page, 140, 'KeyD');
  await page.keyboard.press('KeyK');
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'grandmaDoublePalm');
  expect(await poseBecomes(page, 'player', '2'), 'the contact cel draws at the gameplay camera').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-double-palm-hit-contact-p1-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(await workerHp(page), 'the heavy scores its own damage once').toBe(hpAfterWhiff - 14);
  expect(errors).toEqual([]);
});

test('Retry relaunches the double palm with no stale action and no duplicate damage', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await landPalm(page);
  // The pause menu's restart is the shared reset boundary a Retry uses.
  await page.locator('#pause').click();
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  const maxHp = Number((await page.locator('#worker-hp').textContent())!.split(' / ')[1]);
  expect(await workerHp(page), 'the relaunched target owns full health').toBe(maxHp);
  expect(await attr(page, 'player-action'), 'the relaunched seat starts idle').toBe('');
  await landPalm(page);
  await actionClears(page, 'player');
  expect(await workerHp(page), 'the retried round scores exactly one contact').toBe(maxHp - 14);
  expect(errors).toEqual([]);
});

test('the mirrored seat shows the left-facing kit and the guide lists the heavy route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas evidence on the mirrored seat');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // The stand's second seat mirrors the right-facing kit to face the opponent.
  await load(page, { p2: 'grandma' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-double-palm-idle-p2-mirrored-1366x768-ru.png') });
  expect(errors).toEqual([]);

  // The seat guide lists the same registration through the Heavy route for the
  // seat that drives Grandma.
  await load(page, { p1: 'grandma' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const row = page.locator('#guide-list button').filter({ hasText: 'Я занимала' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('K');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('the Animation Viewer stages the registered scene on the worker-family seat', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas evidence in the viewer');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaDoublePalm&out=hit`);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-scene', 'grandma:grandmaDoublePalm:hit');
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-step', /[1-9]/);
  // The scene loops: capture the contact cel itself, not the opening idle.
  for (let i = 0; i < 100; i++) {
    if (await page.locator('#viewer-canvas').getAttribute('data-sprite') === 'grandmaDoublePalm-2') break;
    await page.waitForTimeout(100);
  }
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-sprite', 'grandmaDoublePalm-2');
  await page.locator('#viewer-canvas').screenshot({ path: path.join(shots, 'grandma-double-palm-viewer-hit-1366x768-ru.png') });
  expect(errors).toEqual([]);

  // The opposite facing stages the same registration mirrored.
  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaDoublePalm&out=hit&side=-1`);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-playing', 'true');
  for (let i = 0; i < 100; i++) {
    if (await page.locator('#viewer-canvas').getAttribute('data-sprite') === 'grandmaDoublePalm-2') break;
    await page.waitForTimeout(100);
  }
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-sprite', 'grandmaDoublePalm-2');
  await page.locator('#viewer-canvas').screenshot({ path: path.join(shots, 'grandma-double-palm-viewer-hit-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});
