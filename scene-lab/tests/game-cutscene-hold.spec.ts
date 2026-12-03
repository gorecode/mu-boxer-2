import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { button, installPad, press, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';

const fixture = harness.devUrl('/tests/fixtures/cutscene.html');
const game = harness.devUrl('/game.html');
const scenesPage = harness.devUrl('/scenes.html');
const scene = (id: string) => scenes.find((item) => item.id === id)!;

async function openFixture(page: Page) {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(fixture);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
}

/** Opens the fixture and starts the intro replay from the menu. */
async function openBackstory(page: Page) {
  await openFixture(page);
  await page.locator('#backstory').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-playing', 'true');
}

async function tapSpace(page: Page) {
  await page.keyboard.down('Space');
  await page.clock.runFor(40);
  await page.keyboard.up('Space');
  await page.clock.runFor(30);
}

async function holdProgress(page: Page): Promise<number> {
  const value = await page.locator('#game-scene').getAttribute('data-hold');
  return value ? Number(value) : 0;
}

test('a short Space advances one cue and keeps playing; key repeat does not add another', async ({ page }) => {
  await openBackstory(page);
  const sceneBox = page.locator('#game-scene');
  await page.keyboard.down('Space');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', repeat: true, bubbles: true, cancelable: true })));
  await page.clock.runFor(50);
  await expect(sceneBox).toHaveAttribute('data-cue', 'murder');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(sceneBox).toHaveAttribute('data-cue', 'pistol');
  await expect(sceneBox).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await expect(page.locator('#cutscene-next')).toBeVisible();
});

test('a partial hold shows progress and advances once; 799ms does not skip; 800ms skips without a follow-up', async ({ page }, info) => {
  await openBackstory(page);
  const sceneBox = page.locator('#game-scene');
  await page.keyboard.down('Space');
  await page.clock.runFor(400);
  await expect(page.locator('#cutscene-hold')).toBeVisible();
  await expect(page.locator('#cutscene-hold-label')).toHaveText('Пропуск сцены');
  await expect(page.locator('#cutscene-hold-full')).toHaveText('Пропуск сцены');
  await expect(page.locator('#cutscene-hold-percent')).toHaveText(/· \d+%$/);
  await expect(page.locator('#cutscene-next-hold')).toHaveText('Отпустить — далее');
  await expect(page.locator('#cutscene-input')).toHaveText('Пробел');
  await expect(page.locator('#cutscene-controls #cutscene-next')).toHaveCount(1);
  await expect(page.locator('#cutscene-controls #cutscene-hold')).toHaveCount(1);
  const progress = await holdProgress(page);
  expect(progress).toBeGreaterThan(0.35);
  expect(progress).toBeLessThan(0.75);
  await page.screenshot({ path: info.outputPath('partial-hold.png') });
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(sceneBox).toHaveAttribute('data-cue', 'pistol');
  await expect(sceneBox).toHaveAttribute('data-hold', '');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');

  await page.keyboard.down('Space');
  await page.clock.runFor(799);
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(sceneBox).toHaveAttribute('data-cue', 'pocket');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');

  await page.keyboard.down('Space');
  await page.clock.runFor(820);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').focus();
  await page.keyboard.up('Space');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', repeat: true, bubbles: true, cancelable: true })));
  await page.clock.runFor(80);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#game-scene')).toHaveCount(0);
});

test('the hint card keeps its geometry while the copy and progress switch, including the compact 320px label', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport copy matrix');
  await openBackstory(page);
  const sceneBox = page.locator('#game-scene');
  const card = page.locator('#cutscene-next');
  await expect(page.locator('#cutscene-next-action')).toHaveText('Далее ▸');
  await expect(page.locator('#cutscene-next-hold')).toHaveText('Удерживать — пропуск');
  await expect(page.locator('#cutscene-hold-label')).toHaveText('');
  const wideIdle = await card.boundingBox();
  await page.keyboard.down('Space');
  await page.clock.runFor(400);
  await expect(page.locator('#cutscene-hold-full')).toHaveText('Пропуск сцены');
  await expect(page.locator('#cutscene-hold-short')).toBeHidden();
  await expect(page.locator('#cutscene-hold-percent')).toHaveText(/· \d+%$/);
  await expect(page.locator('#cutscene-next-hold')).toHaveText('Отпустить — далее');
  await expect(page.locator('#cutscene-hold-label')).toHaveText('Пропуск сцены');
  expect(await card.boundingBox()).toEqual(wideIdle);
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(sceneBox).toHaveAttribute('data-cue', 'pistol');

  await page.setViewportSize({ width: 320, height: 568 });
  await page.clock.runFor(50);
  await expect(page.locator('#cutscene-next-action')).toHaveText('Далее ▸');
  const narrowIdle = await card.boundingBox();
  await page.keyboard.down('Space');
  await page.clock.runFor(400);
  await expect(page.locator('#cutscene-hold-full')).toBeHidden();
  await expect(page.locator('#cutscene-hold-short')).toHaveText('Пропуск');
  await expect(page.locator('#cutscene-hold-short')).toBeVisible();
  await expect(page.locator('#cutscene-hold-percent')).toHaveText(/· \d+%$/);
  expect(await card.boundingBox()).toEqual(narrowIdle);
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(sceneBox).toHaveAttribute('data-hold', '');
});

test('Space on the focused corner fullscreen control toggles it instead of paging the intro', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop corner control');
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#backstory').click();
  const sceneBox = page.locator('#game-scene');
  await expect(sceneBox).toHaveAttribute('data-load', 'ready');
  const cue = await sceneBox.getAttribute('data-cue');
  const fullscreen = page.locator('#game-fullscreen');
  await fullscreen.focus();
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game-root');
  await expect(fullscreen).toHaveAttribute('aria-pressed', 'true');
  await expect(sceneBox).toHaveAttribute('data-cue', cue!);
  await expect(sceneBox).toHaveAttribute('data-hold', '');

  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(fullscreen).toHaveAttribute('aria-pressed', 'false');
  await expect(sceneBox).toHaveAttribute('data-cue', cue!);
  await expect(sceneBox).toHaveAttribute('data-hold', '');
});

test('a loading story chapter never paints a live skip progress', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop loading');
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  const held: Parameters<Parameters<Page['route']>[1]>[0][] = [];
  await page.route('**/art/*.webp', (route) => { held.push(route); });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#new-game').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'intro');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'loading');
  await page.locator('#skip-intro').click();
  const sceneBox = page.locator('#game-scene');
  await expect(sceneBox).toHaveAttribute('data-scene', 'prologue');
  await expect(sceneBox).toHaveAttribute('data-load', 'loading');
  await page.locator('#stage').focus();
  await page.keyboard.down('Space');
  await page.clock.runFor(400);
  await expect(sceneBox).toHaveAttribute('data-hold', '');
  await expect(sceneBox).toHaveAttribute('data-cue', 'training');
  await page.keyboard.up('Space');
  for (const route of held) await route.abort().catch(() => {});
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a paused story chapter never paints a live skip progress', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pause');
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#new-game').click();
  await page.locator('#skip-intro').click();
  const sceneBox = page.locator('#game-scene');
  await expect(sceneBox).toHaveAttribute('data-scene', 'prologue');
  await expect(sceneBox).toHaveAttribute('data-load', 'ready');
  const cue = await sceneBox.getAttribute('data-cue');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'true');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true })));
  await page.clock.runFor(400);
  await expect(sceneBox).toHaveAttribute('data-hold', '');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true, cancelable: true })));
  await page.clock.runFor(500);
  await expect(sceneBox).toHaveAttribute('data-cue', cue!);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
});

test('story cues page, the last cue ends the scene, and a hold opens the fight without awarding it', async ({ page }) => {
  await openFixture(page);
  await page.locator('#new-game').click();
  await page.locator('#skip-intro').click();
  const prologue = scene('prologue');
  const worker = scene('worker');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'prologue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.fastForward(prologue.duration + 400);
  await page.clock.runFor(50);
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'worker');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'obstacle');

  await tapSpace(page);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'request');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-playing', 'true');

  const requestEnd = worker.cues.find((cue) => cue.id === 'request')!.end;
  for (let step = 0; step < 40 && Number(await page.locator('#game-scene').getAttribute('data-time')) < requestEnd - 280; step++) {
    await page.clock.runFor(100);
  }
  await page.keyboard.down('Space');
  await page.clock.runFor(500);
  const moved = await page.locator('#game-scene').getAttribute('data-cue');
  expect(moved).not.toBe('request');
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', moved!);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');

  const last = worker.cues[worker.cues.length - 1].id;
  for (let step = 0; step < worker.cues.length && await page.locator('#game-scene').getAttribute('data-cue') !== last; step++) {
    await tapSpace(page);
  }
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', last);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await tapSpace(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('#fight-stub')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'worker');
});

test('holding Space through a story scene opens the fight and does not continue the story', async ({ page }) => {
  await openFixture(page);
  await page.locator('#new-game').click();
  await page.locator('#skip-intro').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.fastForward(scene('prologue').duration + 400);
  await page.clock.runFor(50);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
  await page.locator('#stage').focus();
  await page.keyboard.down('Space');
  await page.clock.runFor(820);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('#fight-stub')).toContainText('Рабочий');
  await page.keyboard.up('Space');
  await page.clock.runFor(100);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'worker');
});

test('blur, pagehide and a hidden document drop the hold before it can skip', async ({ page }) => {
  await openBackstory(page);
  await page.keyboard.down('Space');
  await page.clock.runFor(300);
  expect(await holdProgress(page)).toBeGreaterThan(0.2);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'murder');
  await page.keyboard.up('Space');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'murder');

  await page.keyboard.down('Space');
  await page.clock.runFor(250);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
  await page.keyboard.up('Space');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.clock.runFor(40);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'murder');

  await page.keyboard.down('Space');
  await page.clock.runFor(250);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
  await page.clock.runFor(700);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'murder');
});

test('a tap during loading does not seek, and holding Space still skips the intro', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  const held: Parameters<Parameters<Page['route']>[1]>[0][] = [];
  await page.route('**/art/*.webp', (route) => { held.push(route); });
  await page.goto(fixture);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#backstory').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'loading');
  await tapSpace(page);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-time', '0');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'murder');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await page.keyboard.down('Space');
  await page.clock.runFor(820);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.keyboard.up('Space');
  for (const route of held) await route.abort().catch(() => {});
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('an art error keeps the story scene, and Space on Retry starts another launch', async ({ page }) => {
  await openFixture(page);
  await page.locator('#new-game').click();
  await page.locator('#skip-intro').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.route('**/art/*.webp', (route) => route.abort());
  await page.locator('#fixture-end-scene').click();
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'worker');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'error');
  const token = await page.locator('body').getAttribute('data-token');
  await page.locator('#stage').focus();
  await page.keyboard.down('Space');
  await page.clock.runFor(900);
  await page.keyboard.up('Space');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'error');
  await expect(page.locator('body')).toHaveAttribute('data-token', token!);
  await page.locator('#retry').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('body')).not.toHaveAttribute('data-token', token!);
});

test('touch tap advances, a hold skips, and pointer cancel drops the gesture', async ({ page }) => {
  await openBackstory(page);
  const next = page.locator('#cutscene-next');
  await next.hover();
  await page.mouse.down();
  await page.clock.runFor(120);
  await page.mouse.up();
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'pistol');

  await next.hover();
  await page.mouse.down();
  await page.clock.runFor(200);
  const pointer = await next.getAttribute('data-pointer');
  expect(pointer).toBeTruthy();
  await page.evaluate((id) => {
    document.getElementById('cutscene-next')!.dispatchEvent(new PointerEvent('pointercancel', {
      bubbles: true, cancelable: true, pointerId: Number(id), button: 0,
    }));
  }, pointer);
  await page.mouse.up();
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'pistol');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');

  await next.hover();
  await page.mouse.down();
  await page.clock.runFor(820);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.mouse.up();
  await page.clock.runFor(40);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
});

test('South pages and skips a cutscene; a hold on the intro opens the prologue; losing the pad drops the hold', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await press(page, 0); // selects the controller; the press is consumed
  await press(page, 0); // the default menu item: a new game
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await expect(page.locator('body')).toHaveAttribute('data-context', 'new-game');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'intro');

  await button(page, 0, true);
  await page.clock.runFor(820);
  await button(page, 0, false);
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'prologue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'training');

  await button(page, 0, true);
  await page.clock.runFor(90);
  await button(page, 0, false);
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'tomorrow');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-playing', 'true');

  await button(page, 0, true);
  await page.clock.runFor(200);
  await expect(page.locator('#cutscene-input')).toHaveText('A / ×');
  await expect(page.locator('#cutscene-hold')).toBeVisible();
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(false));
  await page.clock.runFor(50);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'tomorrow');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(true));
  await button(page, 0, false);
  // The shell hides the pad line during a story scene. The first press only
  // selects the controller, so the cue stays put until a later hold.
  await press(page, 0);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'tomorrow');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');

  await button(page, 0, true);
  await page.clock.runFor(820);
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'worker');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
  await button(page, 0, false);
  await page.clock.runFor(40);
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'worker');
});

test('a Space hold that skips into the fight does not jump, and a later press does', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight');
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#new-game').click();
  await page.locator('#skip-intro').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.fastForward(scene('prologue').duration + 400);
  await page.clock.runFor(50);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
  await page.locator('#stage').focus();
  await page.keyboard.down('Space');
  await page.clock.runFor(820);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  expect(Number(await page.locator('#arena').getAttribute('data-player-y'))).toBe(0);
  await page.keyboard.up('Space');
  await page.clock.runFor(250);
  expect(Number(await page.locator('#arena').getAttribute('data-player-y'))).toBe(0);
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await page.keyboard.down('Space');
  await page.clock.runFor(220);
  expect(Number(await page.locator('#arena').getAttribute('data-player-y'))).toBeGreaterThan(0);
  await page.keyboard.up('Space');
  await page.screenshot({ path: info.outputPath('fight-after-skip.png') });
});

test('the stand player still pauses on Space', async ({ page }) => {
  await page.goto(`${scenesPage}#scene=precinct&t=0`);
  await expect(page.getByRole('button', { name: 'Смотреть сцену', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Смотреть сцену', exact: true }).click();
  await expect(page.locator('#caption-typed')).toContainText('Рабочий');
  const before = Number(await page.locator('#scrub').inputValue());
  await page.locator('#stage').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#paused-mark')).toBeVisible();
  const after = Number(await page.locator('#scrub').inputValue());
  expect(after).toBeGreaterThanOrEqual(before);
  expect(after - before).toBeLessThan(400);
  await page.keyboard.press('Space');
  await expect(page.locator('#paused-mark')).toBeHidden();
  await expect(page.locator('#cutscene-next')).toHaveCount(0);
});

test('English hold copy and reduced motion keep a readable bar', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#settings').click();
  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-back').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#backstory').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-playing', 'true');
  await page.keyboard.down('Space');
  await page.clock.runFor(300);
  await expect(page.locator('#cutscene-input')).toHaveText('Space');
  await expect(page.locator('#cutscene-hold-full')).toHaveText('Skipping scene');
  await expect(page.locator('#cutscene-hold-percent')).toHaveText(/· \d+%$/);
  await expect(page.locator('#cutscene-next-hold')).toHaveText('Release for next');
  await expect(page.locator('#cutscene-hold-label')).toHaveText('Skipping the scene');
  const motion = await page.locator('#cutscene-hold-bar').evaluate((node) => {
    const style = getComputedStyle(node);
    return { width: style.width, animation: style.animationName, transition: style.transitionProperty };
  });
  expect(motion.width).not.toBe('0px');
  expect(motion.animation).toBe('none');
  expect(motion.transition).toBe('none');
  await page.keyboard.up('Space');
});

test('an intro art error keeps the instant skip available and drops the gesture hint', async ({ page }, info) => {
  await page.route('**/art/*.webp', (route) => route.abort());
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#backstory').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'error');
  await expect(page.locator('#skip-intro')).toBeVisible();
  await expect(page.locator('#cutscene-next')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('intro-error.png') });
  await page.locator('#skip-intro').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
});

test('the intro keeps its hint, hold progress and instant skip in one control block', async ({ page }, info) => {
  await openBackstory(page);
  const controls = page.locator('#cutscene-controls');
  await expect(controls).toBeVisible();
  await expect(controls.locator('#cutscene-next')).toHaveCount(1);
  await expect(controls.locator('#cutscene-hold')).toHaveCount(1);
  await expect(controls.locator('#skip-intro')).toHaveCount(1);
  await expect(page.locator('.game-bar #skip-intro')).toHaveCount(0);
  await expect(page.locator('#game-bar')).toHaveCount(0);
  const mobile = info.project.name === 'mobile';
  await expect(controls).toHaveAttribute('data-input', mobile ? 'pointer' : 'keyboard');
  await expect(page.locator('#cutscene-input')).toHaveText(mobile ? 'Касание' : 'Пробел');

  const next = page.locator('#cutscene-next');
  await next.hover();
  await page.mouse.down();
  await page.clock.runFor(80);
  await expect(controls).toHaveAttribute('data-input', 'pointer');
  await expect(page.locator('#cutscene-input')).toHaveText('Касание');
  await page.screenshot({ path: info.outputPath('touch-badge.png') });
  await page.mouse.up();
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'pistol');

  await page.keyboard.down('Space');
  await expect(controls).toHaveAttribute('data-input', 'keyboard');
  await expect(page.locator('#cutscene-input')).toHaveText('Пробел');
  await page.keyboard.up('Space');

  await page.locator('#skip-intro').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
});

test('the hint pair stays inside the viewport and clear of the art, subtitle and corner control at the full size matrix', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport matrix');
  test.setTimeout(240_000);
  type Box = { x: number; y: number; width: number; height: number };
  const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const box = async (selector: string): Promise<Box> => (await page.locator(selector).boundingBox())!;
  const inViewport = (target: Box, viewport: { width: number; height: number }) => {
    expect(target.x).toBeGreaterThanOrEqual(-0.5);
    expect(target.y).toBeGreaterThanOrEqual(-0.5);
    expect(target.x + target.width).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(target.y + target.height).toBeLessThanOrEqual(viewport.height + 0.5);
  };
  const expectNoPageScroll = async () => {
    const scroll = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
    const viewport = page.viewportSize()!;
    expect(scroll.width).toBeLessThanOrEqual(viewport.width);
    expect(scroll.height).toBeLessThanOrEqual(viewport.height);
  };
  const waitForSubtitle = async () => {
    for (let step = 0; step < 40; step++) {
      if (await page.locator('#subtitle').isVisible()) return;
      await page.clock.runFor(200);
    }
    await expect(page.locator('#subtitle')).toBeVisible();
  };
  const sizes = [
    { width: 1366, height: 768 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 320, height: 568 },
    { width: 1920, height: 1080 },
  ];

  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#backstory').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-playing', 'true');

  for (const size of sizes) {
    await page.setViewportSize(size);
    await expect(page.locator('#cutscene-controls')).toBeVisible();
    await expect(page.locator('#skip-intro')).toBeVisible();
    const stage = await box('#stage');
    const controls = await box('#cutscene-controls');
    const skip = await box('#skip-intro');
    const quick = await box('#game-fullscreen');
    expect(controls.y).toBeGreaterThanOrEqual(stage.y + stage.height);
    for (const target of [stage, controls, skip, quick]) inViewport(target, size);
    for (const target of [controls, skip]) expect(overlap(target, quick)).toBe(false);
    await expectNoPageScroll();
    await page.screenshot({ path: info.outputPath(`intro-idle-${size.width}x${size.height}.png`) });
  }

  await page.setViewportSize(sizes[0]);
  await page.clock.runFor(700);
  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.clock.runFor(700);
    await waitForSubtitle();
    const stage = await box('#stage');
    const controls = await box('#cutscene-controls');
    const skip = await box('#skip-intro');
    const quick = await box('#game-fullscreen');
    expect(controls.y).toBeGreaterThanOrEqual(stage.y + stage.height);
    expect(overlap(controls, await box('#subtitle'))).toBe(false);
    expect(overlap(skip, await box('#subtitle'))).toBe(false);
    expect(overlap(skip, quick)).toBe(false);
    expectNoPageScroll();
    await page.screenshot({ path: info.outputPath(`intro-${size.width}x${size.height}.png`) });
    const idleBox = await box('#cutscene-next');
    await page.keyboard.down('Space');
    await page.clock.runFor(400);
    await expect(page.locator('#cutscene-hold')).toBeVisible();
    expect(overlap(await box('#cutscene-controls'), await box('#subtitle'))).toBe(false);
    expect(await box('#cutscene-next')).toEqual(idleBox);
    await page.screenshot({ path: info.outputPath(`intro-hold-${size.width}x${size.height}.png`) });
    await page.keyboard.up('Space');
    await page.clock.runFor(60);
  }

  await page.locator('#skip-intro').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await expect(page.locator('body')).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.clock.runFor(400);
    await expect(cutscene).toHaveAttribute('data-playing', 'true');
    await waitForSubtitle();
    const stage = await box('#stage');
    const controls = await box('#cutscene-controls');
    expect(controls.y).toBeGreaterThanOrEqual(stage.y + stage.height);
    inViewport(stage, size);
    inViewport(controls, size);
    expect(overlap(controls, await box('#subtitle'))).toBe(false);
    await expectNoPageScroll();
    await page.screenshot({ path: info.outputPath(`story-${size.width}x${size.height}.png`) });
    const idleBox = await box('#cutscene-next');
    await page.keyboard.down('Space');
    await page.clock.runFor(400);
    await expect(page.locator('#cutscene-hold')).toBeVisible();
    expect(overlap(await box('#cutscene-controls'), await box('#subtitle'))).toBe(false);
    expect(await box('#cutscene-next')).toEqual(idleBox);
    await page.screenshot({ path: info.outputPath(`story-hold-${size.width}x${size.height}.png`) });
    await page.keyboard.up('Space');
    await page.clock.runFor(60);
  }
});
