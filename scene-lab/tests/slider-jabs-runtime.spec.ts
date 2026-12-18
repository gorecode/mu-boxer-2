import { expect, test, type Page } from '@playwright/test';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';

/**
 * Human Slider jabs on the real DEV fight route (#948): keyboard Light starts
 * the left jab, a confirmed second press chains the right, the recovered next
 * press starts the standalone right, and a landed right can chain the left.
 * Touch and pad smoke the same semantic Light. The Animation Viewer exposes
 * both singles and both pair orders. The named CPU policy is #949. The staged
 * DEV stand is a p1 human seat; both seats and facings are covered by the
 * model tests.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

async function load(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-18T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('slider');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-18T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function walkTo(page: Page, stop: number): Promise<void> {
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 90 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up('KeyD');
}

async function recover(page: Page): Promise<void> {
  for (let i = 0; i < 40 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the jab recovers').toBe('');
}

async function tapLight(page: Page): Promise<void> {
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(40);
}

async function land(page: Page, kind: string, damage: number): Promise<void> {
  const before = await hp(page);
  await tapLight(page);
  expect(await attr(page, 'player-action'), `${kind} starts`).toBe(kind);
  for (let i = 0; i < 40 && await hp(page) === before; i++) await page.clock.runFor(20);
  expect(await hp(page), `${kind} lands once`).toBe(before - damage);
}

test('the DEV fight keyboard Light starts both singles and both legal chain orders', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  await walkTo(page, 230);
  const startX = Number(await attr(page, 'player-x'));
  const hp0 = await hp(page);

  await land(page, 'sliderJabLeft', 9);
  await tapLight(page);
  for (let i = 0; i < 40 && (await attr(page, 'player-action')) !== 'sliderJabRight'; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the confirmed second Light chains the right').toBe('sliderJabRight');
  await recover(page);
  expect(await hp(page), 'the left-first pair lands both lights').toBe(hp0 - 19);
  expect(Number(await attr(page, 'player-x')), 'the pair stays planted').toBe(startX);

  await walkTo(page, 230);
  const rightX = Number(await attr(page, 'player-x'));
  await land(page, 'sliderJabLeft', 9);
  await recover(page);
  await land(page, 'sliderJabRight', 10);
  await tapLight(page);
  for (let i = 0; i < 40 && (await attr(page, 'player-action')) !== 'sliderJabLeft'; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the confirmed right chains the left').toBe('sliderJabLeft');
  await recover(page);
  expect(Number(await attr(page, 'player-x')), 'the right-first pair stays planted').toBe(rightX);
  expect(errors).toEqual([]);
});

test('a far whiff and a held Light never chain the other hand', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route');
  test.setTimeout(120_000);
  await load(page);
  await launch(page);

  await page.keyboard.down('KeyA');
  for (let i = 0; i < 90 && await gap(page) < 420; i++) await page.clock.runFor(60);
  await page.keyboard.up('KeyA');
  const farHp = await hp(page);
  await tapLight(page);
  expect(await attr(page, 'player-action'), 'the far Light starts the left jab').toBe('sliderJabLeft');
  await recover(page);
  expect(await hp(page), 'the far jab whiffs').toBe(farHp);
  await tapLight(page);
  expect(await attr(page, 'player-action'), 'after the recovered whiff the next Light is the right').toBe('sliderJabRight');
  await recover(page);

  await walkTo(page, 230);
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the held Light starts the left jab').toBe('sliderJabLeft');
  await recover(page);
  await page.keyboard.up('KeyJ');
  await page.clock.runFor(40);
  await tapLight(page);
  expect(await attr(page, 'player-action'), 'a held Light without a new press does not skip the alternate').toBe('sliderJabRight');
});

test('the DEV fight answers Light from touch and the standard pad', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pointer and controlled pad routes');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await installPad(page);
  await page.clock.install({ time: new Date('2026-12-18T09:00:00Z') });
  await page.goto(`${origin}/fight.html?renderScale=0.25`);
  await expect(page.locator('#start')).toHaveText(/НАЧАТЬ БОЙ/, { timeout: 30_000 });
  await page.locator('#lineup-p1').selectOption('slider');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-18T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  await page.locator('.arena-shell').focus();

  const lightButton = page.locator('button[data-input="light"]');
  await expect(lightButton).toBeVisible();
  await lightButton.click();
  await page.clock.runFor(80);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'sliderJabLeft');
  await recover(page);
  await page.clock.runFor(300);
  await lightButton.click();
  await page.clock.runFor(80);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'sliderJabRight');
  await recover(page);
  await page.clock.runFor(300);

  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'sliderJabLeft');
});

test('the Animation Viewer lists both Slider jabs and both pair orders', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer route');
  test.setTimeout(120_000);
  await page.goto(`${origin}/animations.html?char=slider&id=sliderJabLeft&out=hit`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderJabLeft');
  await expect(page.locator('#viewer-scene option[value="sliderJabRight"]')).toHaveCount(1);
  await expect(page.locator('#viewer-scene option[value="slider-jab-pair-lr"]')).toHaveCount(1);
  await expect(page.locator('#viewer-scene option[value="slider-jab-pair-rl"]')).toHaveCount(1);
  await page.goto(`${origin}/animations.html?char=slider&id=slider-jab-pair-lr&out=hit`);
  await expect(page.locator('#viewer-scene')).toHaveValue('slider-jab-pair-lr');
});
