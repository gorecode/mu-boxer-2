import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';

const origin = harness.previewBase;
const duration = (id: string) => scenes.find((scene) => scene.id === id)!.duration;
const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const number = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));

/** Primary actions named by the issue: directions, light/heavy, block and both legs. */
const PRIMARY_ACTIONS = ['left', 'right', 'down', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick'];
const primary = (action: string) => `.game-fight [data-input="${action}"]`;

async function reachFight(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${origin}/game.html`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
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

async function expectPrimaryActionsReachable(page: Page): Promise<void> {
  for (const action of PRIMARY_ACTIONS) {
    await expectInsideViewport(page, primary(action));
    await expectReachable(page, primary(action));
  }
  await expectInsideViewport(page, '.game-fight .arena-shell');
  await expectInsideViewport(page, '.game-fight #timer');
  await expectInsideViewport(page, '.game-fight #player-health');
}

async function runUntil(page: Page, limit: number, check: () => Promise<boolean>): Promise<boolean> {
  for (let elapsed = 0; elapsed < limit; elapsed += 20) {
    await page.clock.runFor(20);
    if (await check()) return true;
  }
  return false;
}

const pointer = (pointerId: number, pointerType = 'touch') => ({ pointerId, pointerType, isPrimary: pointerId === 11, button: 0, buttons: 1 });

/** The fake clock also drives the frame after a viewport change, so the shell lays out the new size. */
async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.clock.runFor(50);
}

test('landscape phone shows the arena, HUD and primary touch actions together', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(180_000);
  await reachFight(page);
  await resize(page, 844, 390);

  // The embedded fight owns one screen: nothing primary lives below a scroll.
  const metrics = await page.evaluate(() => {
    const fight = document.querySelector<HTMLElement>('.game-fight')!;
    return {
      documentHeight: document.documentElement.scrollHeight,
      fightScrollHeight: fight.scrollHeight,
      fightClientHeight: fight.clientHeight,
    };
  });
  expect(metrics.documentHeight).toBeLessThanOrEqual(390);
  expect(metrics.fightScrollHeight).toBeLessThanOrEqual(metrics.fightClientHeight + 1);

  await expectPrimaryActionsReachable(page);
  const shell = await page.locator('.game-fight .arena-shell').boundingBox();
  expect(shell!.width / shell!.height).toBeCloseTo(16 / 9, 2);
  await page.locator('#game-root').screenshot({ path: info.outputPath('fight-844x390.png') });

  // The secondary shortcuts stay in their own panel; with the removed service rows
  // they can fit without scrolling, and both legs remain reachable either way.
  const techniques = page.locator('.game-fight .technique-controls');
  await expect(techniques).toBeVisible();
  await expect(page.locator(primary('leadKick'))).toHaveText('ПЕРЕДНЯЯ НОГА');
  expect(await techniques.innerText()).not.toContain(' · ');
  expect(await techniques.locator('button').count()).toBeGreaterThan(2);
  await resize(page, 568, 320);
  await expectPrimaryActionsReachable(page);
  expect(await techniques.locator('button:visible').evaluateAll(buttons =>
    buttons.filter(button => button.scrollWidth > button.clientWidth).map(button => button.textContent))).toEqual([]);
  await page.locator('#game-root').screenshot({ path: info.outputPath('fight-568x320.png') });
  await resize(page, 844, 390);
  for (const leg of ['leadKick', 'rearKick']) await expectReachable(page, primary(leg));
  await techniques.hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => techniques.evaluate(panel => panel.scrollTop)).toBeGreaterThan(0);
  await expectReachable(page, primary('leadKick'));
  await expectReachable(page, primary('rearKick'));

  // Portrait keeps the same primary set on screen without scrolling to it.
  await resize(page, 360, 800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectPrimaryActionsReachable(page);
  await page.locator('#game-root').screenshot({ path: info.outputPath('fight-360x800.png') });
});

test('a short Story list scrolls through every full target without a strike and accepts the last tap', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'native touch route');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 600, height: 280 });
  await reachFight(page);
  const cdp = await page.context().newCDPSession(page);
  const list = page.locator('#game-fight .technique-controls');
  const panel = page.locator('#game-fight .story-moves');
  const state = () => list.evaluate(node => {
    const buttons = [...node.querySelectorAll('button')].filter(button => button.offsetWidth);
    const targets = buttons.flatMap(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      const hit = (dy: number) => button.contains(document.elementFromPoint(x + width / 2, y + dy));
      if (width < 44 || height < 44 || ![.5, height / 2, height - .5].every(hit)) return [];
      return [{ key: button.dataset.input!, x: x + width / 2, y: y + height / 2 }];
    });
    return { top: node.scrollTop, total: buttons.length, targets };
  });
  const swipe = async () => {
    const box = (await list.boundingBox())!;
    const x = box.x + box.width * .7, y = box.y + box.height - 12;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    // Let Chrome sample the finger in real time independently of the paused battle clock.
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 6.5 * i, id: 1 }] });
      await page.waitForTimeout(17);
    }
    await page.waitForTimeout(120);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(32);
  };
  await expect(panel).toHaveAttribute('data-scroll', '');
  const reached = new Set<string>();
  const first = await state();
  expect(first.total).toBe(12);
  expect(first.targets.map(t => t.key)).toContain('jump');
  const start = await arena(page).boundingBox();
  let row = first;
  for (let i = 0; i < 6; i++) {
    for (const t of row.targets) reached.add(t.key);
    expect(row.targets.map(t => t.key)).toEqual(expect.arrayContaining(['leadKick', 'rearKick']));
    if (row.targets.some(t => t.key === 'backfist')) break;
    const top = row.top;
    await swipe();
    await expect.poll(async () => {
      row = await state();
      return row.top > top && row.targets.length >= 4;
    }).toBe(true);
    await expect(arena(page)).toHaveAttribute('data-player-action', '');
    await expect(arena(page)).toHaveAttribute('data-combo-queue', '');
  }
  expect(reached.size).toBe(12);
  await expect(panel).toHaveAttribute('data-end', '');
  expect(await arena(page).boundingBox()).toEqual(start);
  const last = row.targets.find(t => t.key === 'backfist')!;
  await page.touchscreen.tap(last.x, last.y);
  await page.clock.runFor(32);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'backfist');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).not.toHaveAttribute('data-scroll', '');
  expect((await state()).targets).toHaveLength(12);
  await page.setViewportSize({ width: 640, height: 280 });
  await expect(panel).toHaveAttribute('data-scroll', '');
  await expectPrimaryActionsReachable(page);
});

test('primary touch actions combine, rotate and pause inside the compact landscape fight', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(180_000);
  await reachFight(page);
  await resize(page, 844, 390);

  // Two fingers: one holds a direction while the other throws a punch.
  await page.dispatchEvent(primary('right'), 'pointerdown', pointer(11));
  await page.clock.runFor(150);
  const beforePunch = await number(page, 'player-x');
  await page.dispatchEvent(primary('light'), 'pointerdown', pointer(12));
  const punched = await runUntil(page, 300, async () => ['jab', 'cross'].includes((await arena(page).getAttribute('data-player-action')) ?? ''));
  expect(punched).toBe(true);
  await expect(page.locator(primary('right'))).toHaveClass(/active/);
  await page.dispatchEvent(primary('light'), 'pointerup', pointer(12));
  const recovered = await runUntil(page, 1500, async () => (await arena(page).getAttribute('data-player-action') ?? '') === '');
  expect(recovered, 'the punch recovers while the direction stays held').toBe(true);
  await page.clock.runFor(200);
  expect(await number(page, 'player-x')).toBeGreaterThan(beforePunch);

  // Both legs and the block are reachable from the primary rows.
  await page.dispatchEvent(primary('right'), 'pointerup', pointer(11));
  const idle = async () =>
    ((await arena(page).getAttribute('data-player-action')) ?? '') === '' &&
    ((await arena(page).getAttribute('data-player-reaction')) ?? '') === '';
  for (const leg of ['leadKick', 'rearKick']) {
    let recognized = false;
    for (let attempt = 0; attempt < 3 && !recognized; attempt++) {
      expect(await runUntil(page, 2500, idle), 'the fighter is ready for the next action').toBe(true);
      // A technique of the scrollable list commits on the clean lift, not on touch-down.
      await page.dispatchEvent(primary(leg), 'pointerdown', pointer(21));
      await page.dispatchEvent(primary(leg), 'pointerup', pointer(21));
      recognized = await runUntil(page, 500, async () => await arena(page).getAttribute('data-player-action') === leg);
      if (!recognized) await page.clock.runFor(600);
    }
    expect(recognized, `${leg} is recognized from the compact panel`).toBe(true);
    await page.clock.runFor(600);
  }
  const block = page.locator(primary('block'));
  let blocking = false;
  for (let attempt = 0; attempt < 3 && !blocking; attempt++) {
    expect(await runUntil(page, 2500, idle), 'the fighter can raise the guard').toBe(true);
    await block.hover();
    await page.mouse.down();
    blocking = await runUntil(page, 300, async () => ((await arena(page).getAttribute('data-player-block')) ?? '').startsWith('high'));
    await page.mouse.up();
    if (!blocking) await page.clock.runFor(400);
  }
  expect(blocking, 'the block button raises the guard').toBe(true);

  // Rotation during a hold, then the browser's cancel, must not leave movement stuck.
  await page.dispatchEvent(primary('right'), 'pointerdown', pointer(31));
  await page.clock.runFor(120);
  await resize(page, 360, 800);
  await expectPrimaryActionsReachable(page);
  await page.dispatchEvent(primary('right'), 'pointercancel', pointer(31));
  await page.clock.runFor(150);
  const stopped = await number(page, 'player-x');
  await page.clock.runFor(300);
  expect(await number(page, 'player-x')).toBeCloseTo(stopped, 0);
  await expect(page.locator(primary('right'))).not.toHaveClass(/active/);

  // Pause and the guide stay inside the arena and usable on the short screen.
  await resize(page, 844, 390);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expectInsideViewport(page, '#pause-card');
  await page.locator('#pause-guide').click();
  await expectInsideViewport(page, '#guide-card');
  await page.locator('#guide-back').click();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
});

test('a thumb can jump, pause, retry and leave the story on a small phone', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch input');
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await reachFight(page);
  await expectPrimaryActionsReachable(page);
  for (const action of ['shot', 'shotDown', 'dogSummon', 'spin']) await expect(page.locator(primary(action))).toBeHidden();
  const target = async (selector: string) => {
    await expectInsideViewport(page, selector);
    await expectReachable(page, selector);
    const box = await page.locator(selector).boundingBox();
    expect(Math.min(box!.width, box!.height), selector).toBeGreaterThanOrEqual(44);
  };
  for (const button of [...PRIMARY_ACTIONS, 'jump']) await target(primary(button));
  const block = page.locator(primary('block'));
  const restingBlock = await block.boundingBox();
  await block.hover();
  await page.mouse.down();
  await page.clock.runFor(90);
  await expect(page.locator('#guard-state')).toBeVisible();
  expect(await block.boundingBox()).toEqual(restingBlock);
  await page.mouse.up();
  await page.clock.runFor(60);
  await page.locator(primary('jump')).tap();
  expect(await runUntil(page, 600, async () => await number(page, 'player-y') > 0)).toBe(true);
  await page.locator('#pause').tap();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator(primary('jump'))).toBeHidden();
  for (const size of [[568, 320], [320, 568]] as const) {
    await resize(page, size[0], size[1]);
    for (const id of ['#resume', '#pause-guide', '#fight-settings-toggle', '#pause-quit']) await target(id);
  }
  await page.locator('#resume').tap();
  for (let i = 0; i < 95 && !await body(page).getAttribute('data-result'); i++) await page.clock.runFor(1000);
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  for (const size of [[320, 568], [568, 320], [320, 568]] as const) {
    await resize(page, size[0], size[1]);
    await target('#restart');
    await target('#fight-quit');
    expect(await page.locator('#result-copy').evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
  }
  await page.locator('#restart').tap();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#pause').tap();
  await page.locator('#pause-quit').tap();
  await expect(page.locator('#continue')).toBeVisible();
});

test('standalone fight page keeps its own flow instead of the compact game layout', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('.fight-page')).toHaveCSS('display', 'block');
  await expect(page.locator('#arena')).toBeVisible();
  await page.locator('.touch-controls').scrollIntoViewIfNeeded();
  for (const action of ['right', 'light', 'block', 'leadKick', 'rearKick']) {
    await expect(page.locator(`.touch-controls [data-input="${action}"]`)).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
});
