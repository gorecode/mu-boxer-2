import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The Slider's crouching rock-horns jab on the real routes (#964): the DEV
 * fight stand starts the registered clip from the real held-Down Light chord
 * at a distance where both standing jabs whiff and the horn tips reach the
 * real Boxer, the blow lands once with the root planted, the held Down
 * settles back into the crouch and the plain standing Light keeps the jabs.
 * The Animation Viewer lists the exact clip and renders it through the
 * shipped manifest and pose registration, and the same-camera sequence is
 * saved for review. The mirrored seat coverage rides the model tests.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-964');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

interface LedgerRecord {
  key: string; index?: number; id: string; pose?: string;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-crouch-jab-v3/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const poseRecords = ledger.filter(entry => entry.key === 'sliderCrouchJab');

async function load(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-19T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('slider');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-19T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function walkTo(page: Page, stop: number, key = 'KeyD'): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 120 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

async function recover(page: Page): Promise<void> {
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the crouch jab recovers').toBe('');
}

test('the certified runtime cels are served with the ledger hashes', async () => {
  test.skip(harness.previewBase === undefined, 'asset route');
  for (const record of poseRecords) {
    const url = `${origin}/${record.runtime.replace('scene-lab/public/', '')}`;
    const response = await fetch(url);
    expect(response.ok, url).toBe(true);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(createHash('sha256').update(bytes).digest('hex'), record.runtime).toBe(record.runtime_sha256);
  }
});

test('the held-Down Light reaches where the standing jabs whiff, lands once and settles back into the crouch', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  // Both standing jabs whiff at this distance: their fingertip front
  // (~215 world px) cannot reach the standing Boxer, while the crouched
  // rock-horns contact (~277 world px) rides into the hurt envelope.
  await walkTo(page, 310);
  const farHp = await hp(page);
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the standing Light starts the jab').toBe('sliderJabLeft');
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the far jab recovers').toBe('');
  expect(await hp(page), 'the far standing jab whiffs').toBe(farHp);

  // The held Down + Light chord starts the crouching rock-horns jab through
  // the real keyboard route, the root stays planted and the blow lands once.
  await walkTo(page, 310);
  const start = Number(await attr(page, 'player-x'));
  const before = await hp(page);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the held Down + Light starts the crouch jab').toBe('sliderCrouchJab');
  expect(Number(await attr(page, 'player-x')), 'the crouch jab never displaces the root').toBe(start);
  for (let i = 0; i < 240 && await hp(page) === before; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the rock-horns contact lands the full light damage').toBe(before - 10);
  await recover(page);
  // The held Down keeps the crouch after the recovery: the next Light press
  // starts the crouch jab again from the settled stance.
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the next Light from the held crouch starts the crouch jab again').toBe('sliderCrouchJab');
  await recover(page);
  // Releasing Down stands the fighter up: the plain Light keeps the standing jab.
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  const standingHp = await hp(page);
  await walkTo(page, 310);
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(40);
  // The crouch jab never touched the standing alternation: the first whiffed
  // press spent the left hand, so the released plain Light keeps the right.
  expect(await attr(page, 'player-action'), 'the released plain Light keeps the standing alternate').toBe('sliderJabRight');
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the standing jab still whiffs at this distance').toBe(standingHp);
  expect(errors).toEqual([]);
});

async function pauseViewerOnContact(page: Page): Promise<void> {
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  if (!(await page.locator('#viewer-settings').evaluate(node => (node as HTMLDetailsElement).open))) {
    await page.locator('#viewer-settings summary').click();
  }
  await page.locator('#viewer-speed').selectOption('0.25');
  if (await page.locator('#viewer-loop').isChecked()) await page.locator('#viewer-loop').uncheck();
  await page.locator('#viewer-restart').click();
  await expect(frame).toHaveAttribute('data-sprite', 'sliderCrouchJab-1', { timeout: 10_000 });
  if ((await frame.getAttribute('data-playing')) === 'true') await page.locator('#viewer-play').click();
  await expect(frame).toHaveAttribute('data-playing', 'false');
  for (let i = 0; i < 8 && (await frame.getAttribute('data-sprite')) !== 'sliderCrouchJab-2'; i++) {
    await page.locator('#viewer-forward').click();
  }
  await expect(frame).toHaveAttribute('data-sprite', 'sliderCrouchJab-2');
}

async function waitFightCel(page: Page, cel: string, pose: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if ((await attr(page, 'player-cel')) === cel && (await attr(page, 'player-pose')) === pose) return;
    await page.clock.runFor(10);
  }
  expect(await attr(page, 'player-cel'), `the filmed clip reaches ${cel}`).toBe(cel);
  expect(await attr(page, 'player-pose'), `the filmed clip draws pose ${pose}`).toBe(pose);
}

test('the guarded Boxer holds the horn band and the Animation Viewer renders the exact clip', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const viewer = page.locator('#viewer-canvas');
  // The viewer's hit and whiff outcomes of the same scene stay honest.
  await page.goto(`${origin}/animations.html?char=slider&id=sliderCrouchJab&out=hit`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderCrouchJab');
  await pauseViewerOnContact(page);
  expect(await viewer.count(), 'the viewer canvas renders').toBe(1);
  await page.screenshot({ path: path.join(shots(), 'viewer-crouch-jab-hit.png'), fullPage: false });
  await page.locator('#viewer-side').click();
  await expect(viewer).toHaveAttribute('data-side', '-1');
  await expect(viewer).toHaveAttribute('data-sprite', 'sliderCrouchJab-2');
  await page.screenshot({ path: path.join(shots(), 'viewer-crouch-jab-hit-left.png'), fullPage: false });

  await page.goto(`${origin}/animations.html?char=slider&id=sliderCrouchJab&out=whiff`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderCrouchJab');
  await pauseViewerOnContact(page);
  await page.screenshot({ path: path.join(shots(), 'viewer-crouch-jab-whiff.png'), fullPage: false });

  // The same-camera sequence against the actual Boxer with the horn contact
  // boxes visible: the DEV fight stand with the hitbox overlay on.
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
  await walkTo(page, 310);
  const before = await hp(page);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '5');
  await page.screenshot({ path: path.join(shots(), 'fight-crouch-jab-crouch.png'), fullPage: false });
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'sliderCrouchJab');
  await waitFightCel(page, 'windup', '1');
  await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '1');
  await page.screenshot({ path: path.join(shots(), 'fight-crouch-jab-prep.png'), fullPage: false });
  await waitFightCel(page, 'active', '2');
  await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '2');
  await page.screenshot({ path: path.join(shots(), 'fight-crouch-jab-contact.png'), fullPage: false });
  await waitFightCel(page, 'recovery', '3');
  await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '3');
  await page.screenshot({ path: path.join(shots(), 'fight-crouch-jab-recover.png'), fullPage: false });
  await recover(page);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '5');
  await page.screenshot({ path: path.join(shots(), 'fight-crouch-jab-settled.png'), fullPage: false });
  for (let i = 0; i < 240 && await hp(page) === before; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the filmed chord lands the light damage').toBe(before - 10);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});
