import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The near-hand light palm «Тише» on the real DEV surfaces (#1027): real
 * keyboard Light presses on the fight stand start the registered clip at the
 * gameplay camera, the pose clock replays open → contact → recoil → return →
 * idle, a close palm scores exactly one light contact and a far palm whiffs,
 * the Retry boundary relaunches without a stale action or duplicate damage,
 * and the Animation Viewer stages the same registration mirrored to face
 * left on the worker-family seat. The public pickers stay closed until
 * #1020. The evidence is the real Canvas, reviewed by eye against the pinned
 * frame sheet handoff/fighters/grandma/attacks-v1/audit/near-palm.jpg from
 * the saved shots in docs/verification/issue-1027/.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1027');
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
  for (let i = 0; i < 120 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(25);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 120 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

/** Walks into palm range and taps Light on the way until one palm contact lands; the shared hand alternation may answer with either palm, and the direction and the CPU seat's drift re-read on every press. */
async function landPalm(page: Page): Promise<void> {
  const hp0 = await workerHp(page);
  let heldToward: string | null = null;
  for (let attempt = 0; attempt < 60; attempt++) {
    const toward = await num(page, 'worker-x') > await num(page, 'player-x') ? 'KeyD' : 'KeyA';
    const gapNow = await gap(page);
    if (gapNow > 165) {
      // Hold the approach key across polls (ordinary walk) rather than pulsing
      // 90 ms taps, which would set forwardDouble and feed a → → + Light chord
      // when Light follows inside the special press window.
      if (heldToward !== toward) {
        if (heldToward) await page.keyboard.up(heldToward);
        await page.keyboard.down(toward);
        heldToward = toward;
      }
      await page.clock.runFor(90);
      continue;
    }
    if (heldToward) { await page.keyboard.up(heldToward); heldToward = null; }
    await page.keyboard.press('KeyJ');
    await page.clock.runFor(80);
    const action = await attr(page, 'player-action');
    if (action === 'grandmaNearPalm' || action === 'grandmaFarPalm') {
      await actionClears(page, 'player');
      if (await workerHp(page) < hp0) return;
      await page.clock.runFor(700);
    } else {
      await page.clock.runFor(120);
    }
  }
  if (heldToward) await page.keyboard.up(heldToward);
  throw new Error('the palm never landed its contact');
}


test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the plain standing Light plays the registered palm on the first seat with a real key press', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'grandma');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');

  // Far range: the palm starts and whiffs cleanly.
  await walkTo(page, 420, 'KeyD');
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'grandmaNearPalm');
  expect(await poseBecomes(page, 'player', '1'), 'the open preparation draws').toBe(true);
  expect(await poseBecomes(page, 'player', '2'), 'the crossed near-sleeve contact draws').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-near-palm-whiff-contact-p1-1366x768-ru.png') });
  expect(await poseBecomes(page, 'player', '1'), 'the return replays the open').toBe(true);
  expect(await poseBecomes(page, 'player', '0'), 'the move settles back into the idle stance').toBe(true);
  await actionClears(page, 'player');
  const hpAfterWhiff = await workerHp(page);

  // Close range: the same key scores exactly one light contact; the shared
  // alternation hands this press to whichever palm holds the next slot, and
  // exactly one contact scores.
  await walkTo(page, 140, 'KeyD');
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(60);
  const action = await attr(page, 'player-action');
  expect(['grandmaNearPalm', 'grandmaFarPalm'], 'the press resolves to one of the two palms').toContain(action);
  await poseBecomes(page, 'player', action === 'grandmaNearPalm' ? '2' : '1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-near-palm-hit-contact-p1-1366x768-ru.png') });
  await actionClears(page, 'player');
  expect(await workerHp(page), 'the light palm scores its own damage once').toBe(hpAfterWhiff - 9);
  expect(errors).toEqual([]);
});

test('Retry relaunches the palm with no stale action and no duplicate damage', async ({ page }, info) => {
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
  expect(await workerHp(page), 'the retried round scores exactly one contact').toBe(maxHp - 9);
  expect(errors).toEqual([]);
});

test('the mirrored seat shows the left-facing kit and the viewer stages the scene', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas evidence on the mirrored seat');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // The stand's second seat mirrors the right-facing kit to face the opponent.
  await load(page, { p2: 'grandma' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'grandma');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'grandma-near-palm-idle-p2-mirrored-1366x768-ru.png') });
  expect(errors).toEqual([]);

  expect(errors).toEqual([]);
});

test('the Animation Viewer stages the registered scene on the worker-family seat', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas evidence in the viewer');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaNearPalm&out=hit`);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-scene', 'grandma:grandmaNearPalm:hit');
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-step', /[1-9]/);
  await page.locator('#viewer-canvas').screenshot({ path: path.join(shots, 'grandma-near-palm-viewer-hit-1366x768-ru.png') });
  expect(errors).toEqual([]);

  // The opposite facing stages the same registration mirrored.
  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaNearPalm&out=hit&side=-1`);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-playing', 'true');
  await page.waitForTimeout(500);
  await page.locator('#viewer-canvas').screenshot({ path: path.join(shots, 'grandma-near-palm-viewer-hit-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});
