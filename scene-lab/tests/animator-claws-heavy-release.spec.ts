import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { installPad, press, type PadWindow } from './gamepad-helpers.ts';
import { scenes } from '../src/scenes.ts';

/**
 * #894 release evidence: the public Practice route answers the plain Heavy
 * press with the approved standing claw swipes by keyboard and by real touch,
 * the plain Light presses start the bites of #908 and never a claw, and the
 * public Story chapter CPU chooses and lands a swipe on Shopfront.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-894');
const practice = `${harness.previewBase}/practice.html?renderScale=0.25`;
const game = `${harness.previewBase}/game.html?renderScale=0.25&lang=ru`;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

async function settings(page: Page, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  await page.addInitScript(locale => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })), locale);
}

async function canvasPng(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => document.querySelector<HTMLCanvasElement>('#arena')!.toDataURL('image/png'));
  return Buffer.from(data.split(',')[1]!, 'base64');
}

async function saveCanvas(page: Page, name: string): Promise<void> {
  writeFileSync(path.join(shots, name), await canvasPng(page));
}

async function tapKey(page: Page, code: string): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(20);
  await page.keyboard.up(code);
  await page.clock.runFor(20);
}

async function finishAction(page: Page): Promise<void> {
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
}

/** Advances the paused clock until the trainee's own strike has connected. */
async function contactLands(page: Page): Promise<void> {
  for (let i = 0; i < 40 && !(await attr(page, 'player-contacts')).includes('0'); i++) await page.clock.runFor(10);
  expect(await attr(page, 'player-contacts')).toContain('0');
}

async function poseBecomes(page: Page, pose: number): Promise<void> {
  for (let i = 0; i < 30 && (await attr(page, 'player-pose')) !== String(pose); i++) await page.clock.runFor(10);
  await expect(arena(page)).toHaveAttribute('data-player-pose', String(pose));
}

/** Free Practice with the Animator as trainee and an idle Boxer dummy, through the real pickers. */
async function openFreeAnimator(page: Page, input: 'click' | 'tap'): Promise<void> {
  const press = async (locator: ReturnType<Page['locator']>) => input === 'tap' ? locator.tap() : locator.click();
  await page.clock.install({ time: new Date('2026-12-17T09:00:00Z') });
  await page.goto(practice);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-17T10:00:00Z'));
  await page.keyboard.press('Escape');
  await press(page.locator('#practice-pause-picker button[data-practice-mode=free]'));
  for (let i = 0; i < 400 && await attr(page, 'practice-mode') !== 'free'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await page.keyboard.press('Escape');
  const setup = page.locator('#practice-free-setup');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-player=animator]'));
  for (let i = 0; i < 400 && await attr(page, 'free-player') !== 'animator'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-player', 'animator');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-dummy=boxer]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy') !== 'boxer'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'boxer');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-mode=idle]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy-mode') !== 'idle'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'idle');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  // The shared controls guide names the real Heavy command of both swipes.
  await press(setup.locator('#practice-free-guide'));
  const guide = page.locator('#practice-free-guide-list');
  await expect(guide).toBeVisible();
  const heavyCommand = input === 'tap' ? 'СИЛЬНЫЙ' : 'K';
  await expect(guide.locator('.combat-guide-row').filter({ hasText: 'ЛЕВЫЙ ВЗМАХ КОГТЯМИ' })).toContainText(heavyCommand);
  await expect(guide.locator('.combat-guide-row').filter({ hasText: 'ПРАВЫЙ ВЗМАХ КОГТЯМИ' })).toContainText(heavyCommand);
  await press(setup.locator('#practice-free-guide'));
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await press(resume);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(80);
}

async function approach(page: Page, target = 300): Promise<void> {
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 120 && (await gap(page)) > target; i++) await page.clock.runFor(30);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(200);
  expect(await gap(page)).toBeLessThanOrEqual(target + 1);
}

test('public Practice keyboard plays both swipes on Heavy and keeps plain Light for the bites', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await openFreeAnimator(page, 'click');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await approach(page);

  const planted = await num(page, 'player-x');
  const beforeLeft = await hp(page, 'worker');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorLightLeft');
  await poseBecomes(page, 16);
  await contactLands(page);
  await saveCanvas(page, 'practice-keyboard-left-contact-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots, 'practice-keyboard-left-hit-1366x768-ru.png') });
  expect(beforeLeft - await hp(page, 'worker'), 'the left swipe deals its authored 9').toBe(9);
  await finishAction(page);
  expect(await num(page, 'player-x')).toBe(planted);
  await page.clock.runFor(140);

  const beforeRight = await hp(page, 'worker');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorLightRight');
  await poseBecomes(page, 18);
  await contactLands(page);
  await saveCanvas(page, 'practice-keyboard-right-contact-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots, 'practice-keyboard-right-hit-1366x768-ru.png') });
  expect(beforeRight - await hp(page, 'worker'), 'the right swipe deals its authored 10').toBe(10);
  await finishAction(page);
  expect(await num(page, 'player-x')).toBe(planted);
  await page.clock.runFor(140);

  // The Light slots belong to the bites of #908: neither the standing nor the
  // crouching press starts a claw, and the Heavy hand still answers afterwards.
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorStandingBite');
  await finishAction(page);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorCrouchingBite');
  await page.keyboard.up('KeyS');
  await finishAction(page);
  await page.clock.runFor(120);
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', /animatorLight(Left|Right)/);
  await finishAction(page);
  expect(errors).toEqual([]);
});

test('public Practice touch taps the semantic Heavy button into the approved left swipe', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await settings(page, 'ru');
  await openFreeAnimator(page, 'tap');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  const heavy = page.locator('.practice-page > .touch-controls [data-input="heavy"]');
  await expect(heavy).toBeVisible();
  const box = await heavy.boundingBox();
  expect(box, 'heavy has a box').not.toBeNull();
  expect(box!.width, 'heavy width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'heavy height').toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input="heavy"]'), {
    x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
  }), 'heavy is reachable').toBe(true);
  const cdp = await page.context().newCDPSession(page);
  const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(30);
  await cdp.detach();
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorLightLeft');
  await poseBecomes(page, 16);
  await page.screenshot({ path: path.join(shots, 'practice-touch-left-contact-360x800-ru.png') });
  await finishAction(page);
  expect(errors).toEqual([]);
});

test('public Practice pad presses the semantic Heavy button into the approved left swipe', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pad route');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await installPad(page);
  await openFreeAnimator(page, 'click');
  // The pad takes the trainee seat while paused, so selecting it is not a strike.
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, true));
  await page.clock.runFor(30);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, false));
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await resume.click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  expect(await attr(page, 'player-action')).toBe('');
  await press(page, 2);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorLightLeft');
  await poseBecomes(page, 16);
  await page.screenshot({ path: path.join(shots, 'practice-pad-left-contact-1366x768-ru.png') });
  await finishAction(page);
  expect(errors).toEqual([]);
});

test('the public Story chapter CPU chooses and lands a standing claw swipe on Shopfront', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route and full-viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await page.addInitScript(() => localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'animator' })));
  await page.clock.install({ time: new Date('2026-12-17T09:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-12-17T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'animator');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(scenes.find(scene => scene.id === 'animator')!.duration + 500);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'animator');
  await expect(page.locator('body')).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  let fighting = false;
  for (let i = 0; i < 400 && !fighting; i++) {
    await page.clock.runFor(10);
    fighting = await attr(page, 'phase') === 'fighting';
  }
  expect(fighting, 'the Story fight reaches the fighting phase').toBe(true);
  let swipe: { kind: string; pose: string; hp: number } | null = null;
  for (let i = 0; i < 1500 && !swipe; i++) {
    await page.clock.runFor(10);
    const kind = await attr(page, 'worker-action');
    if (kind !== 'animatorLightLeft' && kind !== 'animatorLightRight') continue;
    const pose = await attr(page, 'worker-pose');
    if (pose !== '16' && pose !== '18') continue;
    swipe = { kind, pose, hp: await hp(page, 'player') };
    await saveCanvas(page, 'story-cpu-swipe-contact-1366x768-ru-canvas.png');
    await page.screenshot({ path: path.join(shots, 'story-cpu-swipe-contact-1366x768-ru.png') });
  }
  expect(swipe, 'the named CPU starts and reaches the contact cel of a swipe').not.toBeNull();
  expect(swipe!.hp, 'the landed swipe takes its heavy-normal damage on Street').toBeLessThan(200);
  expect(errors).toEqual([]);
});
