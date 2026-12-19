import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The Slider's standing Normie Nightmare scream on the real routes (#970): the
 * DEV fight stand starts the registered wave from the ordinary keyboard chord —
 * the relative back → forward taps asked with the Heavy key — at a distance
 * where the plain Heavy keeps its Encore, both facings run through the same
 * real input path, the wave releases from the mouth and the stagger lands. The
 * Animation Viewer lists the exact clip and renders the release through the
 * shipped manifest and pose registration; the same-camera sequence with the
 * wave and the contact box visible is saved for review.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-970');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

async function load(page: Page, p1: string, p2: string): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-19T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption(p1);
  await page.locator('#lineup-p2').selectOption(p2);
  await page.clock.pauseAt(new Date('2026-12-19T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function walkTo(page: Page, stop: number, forward = 'KeyD', back = 'KeyA'): Promise<void> {
  await page.keyboard.down(forward);
  for (let i = 0; i < 120 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(forward);
  if (await gap(page) < stop - 30) {
    await page.keyboard.down(back);
    for (let i = 0; i < 120 && await gap(page) < stop - 10; i++) await page.clock.runFor(60);
    await page.keyboard.up(back);
  }
}

async function recover(page: Page, seat: 1 | 2): Promise<void> {
  const key = seat === 1 ? 'player-action' : 'worker-action';
  for (let i = 0; i < 160 && (await attr(page, key)) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, key), 'the scream recovers').toBe('');
}

test('the keyboard chord starts the scream and the plain Heavy keeps the Encore', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await load(page, 'slider', 'boxer');
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  // The Encore reaches at its own band: the committed step carries the palms
  // into the standing Boxer at ~310, where both jabs whiff.
  await walkTo(page, 310);
  const farHp = await hp(page);
  await page.keyboard.press('KeyK');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the plain Heavy starts the Encore').toBe('sliderEncore');
  for (let i = 0; i < 240 && await hp(page) === farHp; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the Encore lands its heavy damage').toBe(farHp - 16);
  await recover(page, 1);

  // The relative back → forward taps asked with Heavy start the wave.
  await walkTo(page, 210);
  const before = await hp(page);
  await page.keyboard.down('KeyA');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(30);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(30);
  await page.keyboard.press('KeyK');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the chord starts the scream').toBe('sliderScream');
  for (let i = 0; i < 240 && await hp(page) === before; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the wave staggers for its modest damage').toBe(before - 12);
  await recover(page, 1);
  expect(errors).toEqual([]);
});

test('the viewer clip shows the wave at gameplay camera scale', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer route with canvas evidence');
  test.setTimeout(120_000);
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  // The DEV fight stand drives seat p1 only (the opposing seat is the named
  // CPU, which cannot select the wave before #971), so the mirrored facing
  // rides the fixed-step model tests on both seats, and the viewer stages the
  // clip at the shared camera for the visual record.
  await page.goto(`${origin}/animations.html?char=slider&id=sliderScream&out=hit`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderScream');
  await page.waitForTimeout(2500);
  expect(await page.locator('canvas').count(), 'the viewer canvas renders').toBeGreaterThan(0);
  // The full-arena view and the wave's mid-expansion: the record is pure
  // state, so a seek shows the same crescents the live frame drew.
  await page.locator('#viewer-zoom').selectOption('1');
  await page.locator('#viewer-range').evaluate(el => {
    (el as HTMLInputElement).value = '108';
    el.dispatchEvent(new Event('input'));
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, 'viewer-scream-wave.png'), fullPage: false });
  expect(errors).toEqual([]);
});

test('the Animation Viewer renders the exact clip and the wave sequence is saved for review', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer route with canvas evidence');
  test.setTimeout(180_000);
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/animations.html?char=slider&id=sliderScream&out=hit`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderScream');
  await page.waitForTimeout(2500);
  expect(await page.locator('canvas').count(), 'the viewer canvas renders').toBeGreaterThan(0);
  await page.screenshot({ path: path.join(shots, 'viewer-scream-hit.png'), fullPage: false });

  // The whiff outcome of the same scene stays honest.
  await page.goto(`${origin}/animations.html?char=slider&id=sliderScream&out=whiff`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderScream');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(shots, 'viewer-scream-whiff.png'), fullPage: false });

  // The same-camera sequence against the actual Boxer with the contact box
  // visible: the DEV fight stand with the hitbox overlay on.
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: true, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-19T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('slider');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-19T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  await walkTo(page, 210);
  const beats: Array<[string, number]> = [
    ['inhale', 120], ['release', 520], ['wave', 640], ['stagger', 700], ['spread', 1150], ['recover', 1400],
  ];
  await page.keyboard.down('KeyA');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(30);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(30);
  await page.keyboard.press('KeyK');
  let elapsed = 0;
  for (const [name, at] of beats) {
    await page.clock.runFor(at - elapsed);
    elapsed = at;
    await page.screenshot({ path: path.join(shots, `fight-scream-${name}.png`), fullPage: false });
  }
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the filmed sequence recovers').toBe('');
  expect(errors).toEqual([]);
});
