import { skipIntro } from './cutscene-input.ts';
import { button, installPad, press, type PadWindow } from './gamepad-helpers.ts';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/** The fixture lives in the dev server only; the pad route needs the real shell. */
const fixture = harness.devUrl('/tests/fixtures/cutscene.html');
const game = harness.devUrl('/game.html');

const sceneBox = (page: Page) => page.locator('#game-scene');
const menu = (page: Page) => page.locator('#cutscene-menu');
const toggle = (page: Page) => page.locator('#cutscene-menu-toggle');
const time = async (page: Page) => Number(await sceneBox(page).getAttribute('data-time'));

async function expectActionOnScreen(action: Locator) {
  await expect(action).toBeInViewport({ ratio: 1 });
  expect(await action.evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return width >= 44 && height >= 44 && element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  }), `action ${await action.getAttribute('id')} should have a reachable touch target`).toBe(true);
}

async function openFixture(page: Page) {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(fixture);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#sound').click();
}

/** Starts the intro replay and waits until it plays. */
async function openBackstory(page: Page) {
  await openFixture(page);
  await page.locator('#backstory').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await expect(sceneBox(page)).toHaveAttribute('data-load', 'ready');
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'true');
}

/** Starts a new game, skips the intro and waits for the prologue to play. */
async function openPrologue(page: Page) {
  await openFixture(page);
  await page.locator('#new-game').click();
  await expect(page.locator('body')).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(sceneBox(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(sceneBox(page)).toHaveAttribute('data-load', 'ready');
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'true');
}

test('Escape pauses the intro at its frame and a second Escape continues from there', async ({ page }) => {
  await openBackstory(page);
  await page.clock.runFor(1200);
  const frozen = await time(page);
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'true');
  await expect(menu(page)).toBeVisible();
  await expect(toggle(page)).toBeHidden();
  await expect(page.locator('#cutscene-resume')).toBeFocused();
  await page.clock.runFor(1500);
  expect(await time(page)).toBe(frozen);
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'false');
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'false');
  await expect(page.locator('#stage')).toBeFocused();
  await page.clock.runFor(300);
  expect(await time(page)).toBeGreaterThan(frozen);
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'true');
});

test('after an Escape close a fresh short Space pages the scene instead of reopening the menu', async ({ page }) => {
  await openBackstory(page);
  await page.clock.runFor(600);
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  // The picture takes the focus back, so the next Space belongs to the scene
  // gesture: a focused pause button would eat it as its own activation.
  await expect(page.locator('#stage')).toBeFocused();
  await expect(sceneBox(page)).toHaveAttribute('data-cue', 'murder');
  await page.keyboard.down('Space');
  await page.clock.runFor(120);
  await page.keyboard.up('Space');
  await page.clock.runFor(80);
  await expect(sceneBox(page)).toHaveAttribute('data-cue', 'pistol');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'true');
  // The accessible pause button stays one Shift+Tab away from the picture.
  await page.keyboard.press('Shift+Tab');
  await expect(toggle(page)).toBeFocused();
});

test('after an Escape close a held Space still performs the agreed skip', async ({ page }) => {
  await openBackstory(page);
  await page.clock.runFor(300);
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await expect(page.locator('#stage')).toBeFocused();
  await page.keyboard.down('Space');
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await page.clock.runFor(400);
  // The hold crosses the skip threshold: the intro replay ends in the menu.
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.keyboard.up('Space');
  await page.clock.runFor(80);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
});

test('the prologue pages the same way after an Escape close', async ({ page }) => {
  await openPrologue(page);
  await page.clock.runFor(600);
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await expect(page.locator('#stage')).toBeFocused();
  await expect(sceneBox(page)).toHaveAttribute('data-cue', 'training');
  await page.keyboard.down('Space');
  await page.clock.runFor(120);
  await page.keyboard.up('Space');
  await page.clock.runFor(80);
  await expect(sceneBox(page)).toHaveAttribute('data-cue', 'tomorrow');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
});

test('a Space held into the pause stays absorbed until release and mouse resume returns the scene', async ({ page }) => {
  await openBackstory(page);
  await page.locator('#stage').focus();
  await page.keyboard.down('Space');
  await page.clock.runFor(300);
  // Opening the menu over the held key latches it: the gesture is dropped and
  // the key stays owned until its physical release.
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await expect(sceneBox(page)).toHaveAttribute('data-hold', '');
  await page.clock.runFor(700);
  await expect(sceneBox(page)).toHaveAttribute('data-hold', '');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  const frozen = await time(page);
  await page.clock.runFor(300);
  expect(await time(page)).toBe(frozen);
  await page.keyboard.up('Space');
  await page.clock.runFor(80);
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  // The mouse resume must not leave the key on an interactive control: the
  // picture takes focus and a fresh short Space pages the scene again.
  await page.locator('#cutscene-resume').click();
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await expect(page.locator('#stage')).toBeFocused();
  await expect(sceneBox(page)).toHaveAttribute('data-cue', 'murder');
  await page.keyboard.down('Space');
  await page.clock.runFor(120);
  await page.keyboard.up('Space');
  await page.clock.runFor(80);
  await expect(sceneBox(page)).toHaveAttribute('data-cue', 'pistol');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
});

test('the corner button and the resume action work with the mouse and keep the frame', async ({ page }) => {
  await openBackstory(page);
  await page.clock.runFor(900);
  const frozen = await time(page);
  await toggle(page).click();
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await page.clock.runFor(600);
  expect(await time(page)).toBe(frozen);
  await page.locator('#cutscene-resume').click();
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await page.clock.runFor(250);
  expect(await time(page)).toBeGreaterThan(frozen);
});

test('a story scene pauses on Escape and its main-menu action quits without finishing the route', async ({ page }) => {
  await openPrologue(page);
  await page.clock.runFor(1000);
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'true');
  const frozen = await time(page);
  await page.clock.runFor(1200);
  expect(await time(page)).toBe(frozen);
  await page.locator('#cutscene-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  // The route was left, not completed: the replay opens the intro, not the next chapter.
  await page.locator('#backstory').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await expect(sceneBox(page)).toHaveAttribute('data-scene', 'intro');
});

test('the menu opens during loading, holds the launch and continues into the picture', async ({ page }) => {
  const held: Parameters<Parameters<Page['route']>[1]>[0][] = [];
  await page.route('**/art/*.webp', (route) => { held.push(route); });
  await openFixture(page);
  await page.locator('#backstory').click();
  await expect(sceneBox(page)).toHaveAttribute('data-load', 'loading');
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'true');
  for (const route of held) await route.continue().catch(() => {});
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(sceneBox(page)).toHaveAttribute('data-load', 'ready');
  // The open menu owns the launch: no autoplay behind it.
  await page.clock.runFor(400);
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'false');
  await page.locator('#cutscene-resume').click();
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'true');
});

test('a failed intro keeps its recovery actions and the menu still reaches the main menu', async ({ page }) => {
  await page.route('**/art/*.webp', (route) => route.abort());
  await openFixture(page);
  await page.locator('#backstory').click();
  await expect(page.locator('#retry')).toBeVisible();
  await expect(toggle(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await page.locator('#cutscene-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
});

test('a failed story chapter opens the menu and closes it back onto the recovery actions', async ({ page }) => {
  await page.route('**/art/prologue-*.webp', (route) => route.abort());
  await openFixture(page);
  await page.locator('#new-game').click();
  await expect(page.locator('body')).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#quit')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  // The picture takes the focus back and the recovery actions remain reachable.
  await expect(page.locator('#stage')).toBeFocused();
  await expect(page.locator('#retry')).toBeVisible();
  await expect(toggle(page)).toBeVisible();
});

test('pause offers an explicit skip for a ready scene', async ({ page }) => {
  await openPrologue(page);
  await toggle(page).click();
  await page.getByRole('button', { name: 'Пропустить сцену' }).click();
  await expect(sceneBox(page)).toHaveAttribute('data-scene', 'worker');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'worker');
});

test('a permanently unavailable chapter illustration can be skipped into the same fight', async ({ page }, info) => {
  const mobile = info.project.name === 'mobile';
  const portrait = { width: 320, height: 568 };
  await page.setViewportSize(mobile ? portrait : { width: 1366, height: 768 });
  const activate = (selector: string) => mobile ? page.locator(selector).tap() : page.locator(selector).click();
  await page.addInitScript(() => localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'bandit' })));
  await page.route('**/art/bandit-queue-v2.webp', route => route.abort());
  await page.goto(`${harness.previewBase}/`);
  await activate('#continue');
  await expect(sceneBox(page)).toHaveAttribute('data-load', 'error');
  const evidence = verificationDirectory(info, 'cutscene-recovery');
  for (const viewport of [portrait, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    for (const id of ['retry', 'cutscene-recovery-skip', 'quit']) await expectActionOnScreen(page.locator(`#${id}`));
    await page.screenshot({ path: `${evidence}/recovery-${viewport.width}x${viewport.height}.png` });
    await activate('#cutscene-menu-toggle');
    for (const id of ['cutscene-resume', 'cutscene-menu-skip', 'cutscene-quit']) await expectActionOnScreen(page.locator(`#${id}`));
    await activate('#cutscene-resume');
  }
  const zoom = await page.addStyleTag({ content: '.cutscene-panel-actions { zoom: 2; }' });
  await activate('#cutscene-menu-toggle');
  await page.keyboard.press('Tab');
  await expect(page.locator('#cutscene-menu-skip')).toBeFocused();
  await expectActionOnScreen(page.locator('#cutscene-menu-skip'));
  await page.keyboard.press('Tab');
  await expect(page.locator('#cutscene-quit')).toBeFocused();
  await expectActionOnScreen(page.locator('#cutscene-quit'));
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await zoom.evaluate(style => style.parentNode?.removeChild(style));
  await activate('#continue');
  await expect(sceneBox(page)).toHaveAttribute('data-load', 'error');
  const token = await page.locator('body').getAttribute('data-token');
  await activate('#retry');
  await expect(page.locator('body')).not.toHaveAttribute('data-token', token!);
  await expect(sceneBox(page)).toHaveAttribute('data-load', 'error');
  await activate('#cutscene-recovery-skip');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('body')).toHaveAttribute('data-result', '');
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
});

test('a held Space neither closes the menu nor launches anything after the quit', async ({ page }) => {
  await openBackstory(page);
  await page.locator('#stage').focus();
  await page.keyboard.down('Space');
  await page.clock.runFor(500);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  // Opening the menu drops the gesture and keeps the physical key owned.
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await expect(sceneBox(page)).toHaveAttribute('data-hold', '');
  // While the menu is open the gesture must not arm again.
  await page.keyboard.down('Space');
  await page.clock.runFor(850);
  await expect(sceneBox(page)).toHaveAttribute('data-hold', '');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  // The quit hands the still-held Space to the latch: releasing it on the menu
  // must not confirm a menu item, and the story must not relaunch.
  await page.locator('#cutscene-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.keyboard.up('Space');
  await page.clock.runFor(80);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(sceneBox(page)).toHaveCount(0);
  // A fresh Space press works on the menu again: still nothing launches blind.
  await page.keyboard.down('Space');
  await page.clock.runFor(80);
  await page.keyboard.up('Space');
  await page.clock.runFor(80);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
});

test('a stale launch cannot page the next one: the menu state does not survive a new run', async ({ page }) => {
  await openBackstory(page);
  await page.keyboard.press('Escape');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await page.locator('#cutscene-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await expect(page.locator('body')).toHaveAttribute('data-context', 'new-game');
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await expect(page.locator('#cutscene-resume')).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(sceneBox(page)).toHaveAttribute('data-load', 'ready');
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'true');
});

test('touch opens and closes the pause menu without paging the scene', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  await openBackstory(page);
  await page.clock.runFor(800);
  const frozen = await time(page);
  await toggle(page).tap();
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await page.clock.runFor(400);
  expect(await time(page)).toBe(frozen);
  await page.locator('#cutscene-resume').tap();
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await page.clock.runFor(300);
  expect(await time(page)).toBeGreaterThan(frozen);
});

test('a standard pad opens the menu with East, continues with South and quits through the list', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await press(page, 0); // selects the controller
  await press(page, 0); // the default menu item: a new game
  await expect(sceneBox(page)).toHaveAttribute('data-scene', 'intro');
  await expect(sceneBox(page)).toHaveAttribute('data-load', 'ready');
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'true');

  await button(page, 1, true); // East: the back button of the screen opens the menu
  await page.clock.runFor(40);
  await button(page, 1, false);
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'true');
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'false');

  await press(page, 0); // South confirms the focused resume action
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'closed');
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'false');
  await expect(sceneBox(page)).toHaveAttribute('data-playing', 'true');

  await button(page, 1, true);
  await page.clock.runFor(40);
  await button(page, 1, false);
  await expect(sceneBox(page)).toHaveAttribute('data-menu', 'open');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setAxis(1, 1));
  await page.clock.runFor(60);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setAxis(1, 0));
  await page.clock.runFor(40);
  await expect(page.locator('#cutscene-menu-skip')).toBeFocused();
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setAxis(1, 1));
  await page.clock.runFor(60);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setAxis(1, 0));
  await page.clock.runFor(40);
  await expect(page.locator('#cutscene-quit')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
});
