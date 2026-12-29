import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { button, installPad, press, type PadWindow } from './gamepad-helpers.ts';
import { skipIntro } from './cutscene-input.ts';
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

/** The idle frame shows only the scene: no control row and no visible hint. */
async function expectIdleFrame(page: Page) {
  await expect(page.locator('#cutscene-controls')).toHaveCount(0);
  await expect(page.locator('#cutscene-next')).toHaveCount(0);
  await expect(page.locator('#skip-intro')).toHaveCount(0);
  await expect(page.locator('#cutscene-hint')).toBeHidden();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
}

test('a short Space advances one cue and keeps playing; key repeat does not add another', async ({ page }) => {
  await openBackstory(page);
  const sceneBox = page.locator('#game-scene');
  await expectIdleFrame(page);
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
});

test('a tap never flashes the hint, and a recognized hold reveals it inside the picture', async ({ page }, info) => {
  await openBackstory(page);
  const frame = page.locator('#cutscene-frame');
  const idle = await frame.boundingBox();
  await page.keyboard.down('Space');
  await page.clock.runFor(200);
  await expect(page.locator('#cutscene-hint')).toBeHidden();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
  await page.clock.runFor(200);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await expect(page.locator('#cutscene-hint-text')).toHaveText('Удерживайте, чтобы пропустить');
  await expect(page.locator('#cutscene-hint-glyph')).toHaveText('Пробел');
  await expect(page.locator('#cutscene-hint-track')).toHaveAttribute('aria-valuenow', /4[5-9]|5[0-9]/);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', /.+/);
  expect(await frame.boundingBox()).toEqual(idle);
  await page.screenshot({ path: info.outputPath('hold-hint.png') });
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(page.locator('#cutscene-hint')).toBeHidden();
});

test('an early release after the visible hint cancels the skip and keeps the cue', async ({ page }) => {
  await openBackstory(page);
  const sceneBox = page.locator('#game-scene');
  await page.keyboard.down('Space');
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(sceneBox).toHaveAttribute('data-cue', 'murder');
  await expect(sceneBox).toHaveAttribute('data-hold', '');
  await expect(page.locator('#cutscene-hint')).toBeHidden();
  // The cancelled gesture must not skip or page later either.
  await page.clock.runFor(700);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await expect(sceneBox).toHaveAttribute('data-cue', 'murder');
});

test('a recognized hold released at 799ms cancels, 800ms skips once, and the latch guards the next screen', async ({ page }) => {
  await openBackstory(page);
  const sceneBox = page.locator('#game-scene');
  await page.keyboard.down('Space');
  await page.clock.runFor(799);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(sceneBox).toHaveAttribute('data-cue', 'murder');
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
  await skipIntro(page);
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
  await skipIntro(page);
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
  await skipIntro(page);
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
  await skipIntro(page);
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

test('blur, pagehide and a hidden document drop the hold and hide the hint before it can skip', async ({ page }) => {
  await openBackstory(page);
  await page.keyboard.down('Space');
  await page.clock.runFor(450);
  expect(await holdProgress(page)).toBeGreaterThan(0.2);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
  await expect(page.locator('#cutscene-hint')).toBeHidden();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'murder');
  await page.keyboard.up('Space');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'murder');

  await page.keyboard.down('Space');
  await page.clock.runFor(450);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
  await page.keyboard.up('Space');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.clock.runFor(40);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'murder');

  await page.keyboard.down('Space');
  await page.clock.runFor(450);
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
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await page.clock.runFor(320);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.keyboard.up('Space');
  for (const route of held) await route.abort().catch(() => {});
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('an art error keeps the story scene, and Space on Retry starts another launch', async ({ page }) => {
  await openFixture(page);
  await page.locator('#new-game').click();
  await skipIntro(page);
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

test('touch tap advances, a hold shows the in-frame hint and skips, and pointer cancel drops the gesture', async ({ page }, info) => {
  await openBackstory(page);
  const frame = page.locator('#cutscene-frame');
  await frame.hover();
  await page.mouse.down();
  await page.clock.runFor(120);
  await page.mouse.up();
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'pistol');

  await frame.hover();
  await page.mouse.down();
  await page.clock.runFor(200);
  const pointer = await frame.getAttribute('data-pointer');
  expect(pointer).toBeTruthy();
  await page.evaluate((id) => {
    document.getElementById('cutscene-frame')!.dispatchEvent(new PointerEvent('pointercancel', {
      bubbles: true, cancelable: true, pointerId: Number(id), button: 0,
    }));
  }, pointer);
  await page.mouse.up();
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'pistol');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');

  await frame.hover();
  await page.mouse.down();
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await expect(page.locator('#cutscene-hint-glyph')).toHaveText('Касание');
  await page.screenshot({ path: info.outputPath('touch-hold-hint.png') });
  await page.clock.runFor(320);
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
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await expect(page.locator('#cutscene-hint-glyph')).toHaveText('A / ×');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(false));
  await page.clock.runFor(50);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-hold', '');
  await expect(page.locator('#cutscene-hint')).toBeHidden();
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
  await skipIntro(page);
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
  await expect(page.locator('#cutscene-frame')).toHaveCount(0);
});

test('English hint copy and reduced motion keep a readable bar', async ({ page }) => {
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
  await expectIdleFrame(page);
  await page.keyboard.down('Space');
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await expect(page.locator('#cutscene-hint-glyph')).toHaveText('Space');
  await expect(page.locator('#cutscene-hint-text')).toHaveText('Hold to skip the scene');
  await expect(page.locator('#cutscene-hold-label')).toHaveText('Skipping the scene');
  const motion = await page.locator('#cutscene-hint-bar').evaluate((node) => {
    const style = getComputedStyle(node);
    return { width: style.width, animation: style.animationName, transition: style.transitionProperty };
  });
  expect(motion.width).not.toBe('0px');
  expect(motion.animation).toBe('none');
  expect(motion.transition).toBe('none');
  await page.keyboard.up('Space');
});

test('an intro art error keeps the recovery action, drops every button and keeps the hold escape', async ({ page }, info) => {
  await page.route('**/art/*.webp', (route) => route.abort());
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#backstory').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'error');
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#skip-intro')).toHaveCount(0);
  await expect(page.locator('#cutscene-next')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('intro-error.png') });
  await page.keyboard.down('Space');
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await page.clock.runFor(320);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
});

test('the idle frame shows only the scene; the gesture hint and its glyph switch with the input device', async ({ page }, info) => {
  await openBackstory(page);
  await expectIdleFrame(page);
  await expect(page.locator('#cutscene-scene-help')).toBeAttached();

  const stage = page.locator('#stage');
  await stage.hover();
  await page.mouse.down();
  await page.clock.runFor(120);
  await page.mouse.up();
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'pistol');

  await stage.hover();
  await page.mouse.down();
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await expect(page.locator('#cutscene-hint-glyph')).toHaveText('Касание');
  await page.screenshot({ path: info.outputPath('touch-hold-hint.png') });
  await page.mouse.up();
  await page.clock.runFor(40);
  await expect(page.locator('#cutscene-hint')).toBeHidden();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'pistol');

  await page.keyboard.down('Space');
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint-glyph')).toHaveText('Пробел');
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', 'pistol');

  await page.keyboard.down('Space');
  await page.clock.runFor(820);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.keyboard.up('Space');
  await page.clock.runFor(40);
});

test('compact pause and hold controls leave the speaker, picture and progress clear through rotation', async ({ page }, info) => {
  const touch = info.project.name === 'mobile';
  const locale = touch ? 'en' : 'ru';
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(lang => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, locale: lang, soundEnabled: false }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'worker' }));
  }, locale);
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(harness.previewUrl('/game.html'));
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  const activate = (id: string) => touch ? page.locator(id).tap() : page.locator(id).click();
  await activate('#continue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(450);
  await expect(page.locator('#speaker')).toBeVisible();
  const stage = page.locator('#stage');
  const picture = (await stage.boundingBox())!;
  const cue = await page.locator('#game-scene').getAttribute('data-cue');
  // The gutter is not another surface for paging through the story.
  if (touch) await page.touchscreen.tap(22, 190);
  else await page.mouse.click(22, 190);
  await page.clock.runFor(80);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-cue', cue!);
  const cdp = await page.context().newCDPSession(page);
  if (touch) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
      { x: picture.x + picture.width / 2, y: picture.y + picture.height / 2, id: 1 },
    ] });
  } else await page.keyboard.down('Space');
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint-glyph')).toHaveText(touch ? 'Touch' : 'Пробел');
  expect(await stage.boundingBox()).toEqual(picture);
  for (const [width, height] of [[844, 390], [568, 320], [422, 195], [320, 568], [390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    const clear = await page.evaluate(() => {
      const el = (id: string) => document.getElementById(id)!;
      const rect = (id: string) => el(id).getBoundingClientRect();
      const separate = (a: DOMRect, b: DOMRect) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
      const hint = rect('cutscene-hint'), pause = rect('cutscene-menu-toggle');
      const hit = document.elementFromPoint(pause.x + pause.width / 2, pause.y + pause.height / 2);
      const ids = ['speaker', 'caption', 'cutscene-hint-track', 'cutscene-hint-glyph', 'cutscene-hint-text'];
      const bar = rect('cutscene-hint-bar');
      return el('cutscene-menu-toggle').contains(hit) && Math.min(pause.width, pause.height) >= 44 &&
        separate(pause, hint) && separate(pause, rect('stage')) && separate(hint, rect('stage')) &&
        bar.width > 0 && bar.width < rect('cutscene-hint-track').width &&
        ids.every(id => {
          const box = rect(id);
          return box.height > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
            el(id).scrollWidth <= el(id).clientWidth + 1 && separate(box, pause);
        });
    });
    expect(clear, `${locale} ${width}×${height}`).toBe(true);
  }
  if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  else await page.keyboard.up('Space');
  await page.clock.runFor(80);
  await expect(page.locator('#cutscene-hint')).toBeHidden();
  await activate('#cutscene-menu-toggle');
  await expect(page.locator('#cutscene-resume')).toBeFocused();
  await activate('#cutscene-resume');
  await expect(stage).toBeFocused();
});

test('the in-frame hint stays inside the viewport and clear of the art, subtitle and corner control at the full size matrix', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport matrix');
  test.setTimeout(240_000);
  type Box = { x: number; y: number; width: number; height: number };
  const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const contains = (outer: Box, inner: Box) =>
    inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5;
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
    await expectIdleFrame(page);
    const stage = await box('#stage');
    const quick = await box('#game-fullscreen');
    for (const target of [stage, quick]) inViewport(target, size);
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
    const quick = await box('#game-fullscreen');
    inViewport(stage, size);
    inViewport(quick, size);
    expectNoPageScroll();
    await page.screenshot({ path: info.outputPath(`intro-${size.width}x${size.height}.png`) });
    const idleStage = await box('#stage');
    await page.keyboard.down('Space');
    await page.clock.runFor(500);
    await expect(page.locator('#cutscene-hint')).toBeVisible();
    const frame = await box('#cutscene-frame');
    const hint = await box('#cutscene-hint');
    const subtitle = await page.locator('#subtitle').boundingBox();
    expect(contains(frame, hint), 'the hint must live inside the picture frame').toBe(true);
    if (subtitle) expect(overlap(hint, subtitle)).toBe(false);
    expect(overlap(hint, quick)).toBe(false);
    inViewport(hint, size);
    expect(await box('#stage')).toEqual(idleStage);
    await page.screenshot({ path: info.outputPath(`intro-hold-${size.width}x${size.height}.png`) });
    await page.keyboard.up('Space');
    await page.clock.runFor(60);
    await expect(page.locator('#cutscene-hint')).toBeHidden();
  }

  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await expect(page.locator('body')).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.clock.runFor(400);
    await expect(cutscene).toHaveAttribute('data-playing', 'true');
    await waitForSubtitle();
    const stage = await box('#stage');
    inViewport(stage, size);
    await expectNoPageScroll();
    await page.screenshot({ path: info.outputPath(`story-${size.width}x${size.height}.png`) });
    const idleStage = await box('#stage');
    await page.keyboard.down('Space');
    await page.clock.runFor(500);
    await expect(page.locator('#cutscene-hint')).toBeVisible();
    const frame = await box('#cutscene-frame');
    const hint = await box('#cutscene-hint');
    const subtitle = await page.locator('#subtitle').boundingBox();
    expect(contains(frame, hint), 'the hint must live inside the picture frame').toBe(true);
    if (subtitle) expect(overlap(hint, subtitle)).toBe(false);
    inViewport(hint, size);
    expect(await box('#stage')).toEqual(idleStage);
    await page.screenshot({ path: info.outputPath(`story-hold-${size.width}x${size.height}.png`) });
    await page.keyboard.up('Space');
    await page.clock.runFor(60);
    await expect(page.locator('#cutscene-hint')).toBeHidden();
  }
});
