import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The Slider's jumping knee normal on the real routes (#982): the DEV fight
 * stand starts the registered clip from the plain neutral Rear Kick press at a
 * distance where the standing jabs whiff and the airborne knee reaches the
 * real Boxer, the single airborne blow lands while the body is clearly off the
 * floor and the distinct landing recovers to the stance while the reserved
 * chords keep their bindings. The Animation Viewer lists the exact clip and
 * renders both facings through the shipped manifest and pose registration, and
 * the same-camera sequence is saved for review against the pinned GIF.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-982');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

interface LedgerRecord {
  key: string; index?: number; id: string; pose?: string;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-jumping-knee-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const poseRecords = ledger.filter(entry => entry.key === 'sliderJumpingKnee');

async function load(page: Page, hitboxes = false): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  if (hitboxes) {
    await page.addInitScript(() => {
      const settings = JSON.parse(localStorage.getItem('mu-boxer.settings')!);
      settings.dev.showHitboxes = true;
      localStorage.setItem('mu-boxer.settings', JSON.stringify(settings));
    });
  }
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
  for (let i = 0; i < 200 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the jumping knee recovers').toBe('');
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

test('the plain Rear Kick reaches where the jabs whiff, lands airborne once and settles back into the stance', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  // Both standing jabs whiff at this distance: their horn-tip front
  // (~215 world px) sits past the standing Boxer's near edge, while the
  // airborne knee (~179 world px plus the committed arc) rides into the
  // hurt envelope from the corridor past the jab band.
  await walkTo(page, 285);
  const farHp = await hp(page);
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the standing Light starts the jab').toBe('sliderJabLeft');
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the far jab recovers').toBe('');
  expect(await hp(page), 'the far standing jab whiffs').toBe(farHp);

  // The plain neutral Rear Kick starts the jumping knee through the real
  // keyboard route: the dip keeps the body grounded, the airborne contact
  // resolves while the body is off the floor and the distinct landing is
  // harmless. The reserved Lead Kick chord keeps the standing knee.
  await walkTo(page, 285);
  const startX = Number(await attr(page, 'player-x'));
  const before = await hp(page);
  await page.keyboard.press('KeyN');
  await page.clock.runFor(30);
  expect(await attr(page, 'player-action'), 'the plain Lead Kick still starts the standing knee').toBe('sliderKnee');
  await recover(page);
  expect(await hp(page), 'the standing knee cannot reach the corridor gap').toBe(before);
  await page.keyboard.press('KeyM');
  await page.clock.runFor(30);
  expect(await attr(page, 'player-action'), 'the plain Rear Kick starts the jumping knee').toBe('sliderKneeJump');
  // The takeoff leaves the floor: the drawn body rides the model's arc.
  for (let i = 0; i < 40 && Number(await attr(page, 'player-y')) === 0; i++) await page.clock.runFor(10);
  expect(Number(await attr(page, 'player-y')), 'the arc lifts the body off the floor').toBeGreaterThan(0);
  for (let i = 0; i < 240 && await hp(page) === before; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the airborne knee lands the full normal damage').toBe(before - 14);
  expect(Number(await attr(page, 'player-x')), 'the committed arc carries the root forward').toBeGreaterThan(startX);
  await recover(page);
  expect(Number(await attr(page, 'player-y')), 'the landing returns the body to the floor').toBe(0);
  // The held key never repeats: the settled stance stays idle.
  await page.clock.runFor(400);
  expect(await attr(page, 'player-action'), 'no second jump starts from the held key').toBe('');
  expect(await hp(page), 'the held key scored exactly once').toBe(before - 14);
  expect(errors).toEqual([]);
});

async function pauseViewerOnContact(page: Page, cel: string): Promise<void> {
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  if (!(await page.locator('#viewer-settings').evaluate(node => (node as HTMLDetailsElement).open))) {
    await page.locator('#viewer-settings summary').click();
  }
  await page.locator('#viewer-speed').selectOption('0.25');
  if (await page.locator('#viewer-loop').isChecked()) await page.locator('#viewer-loop').uncheck();
  await page.locator('#viewer-restart').click();
  await expect(frame).toHaveAttribute('data-sprite', 'sliderJumpingKnee-0', { timeout: 10_000 });
  if ((await frame.getAttribute('data-playing')) === 'true') await page.locator('#viewer-play').click();
  await expect(frame).toHaveAttribute('data-playing', 'false');
  for (let i = 0; i < 8 && (await frame.getAttribute('data-sprite')) !== cel; i++) {
    await page.locator('#viewer-forward').click();
  }
  await expect(frame).toHaveAttribute('data-sprite', cel);
}

async function waitFightCel(page: Page, cel: string, pose: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if ((await attr(page, 'player-cel')) === cel && (await attr(page, 'player-pose')) === pose) return;
    await page.clock.runFor(10);
  }
  expect(await attr(page, 'player-cel'), `the filmed clip reaches ${cel}`).toBe(cel);
  expect(await attr(page, 'player-pose'), `the filmed clip draws pose ${pose}`).toBe(pose);
}

test('the mirrored facing renders the same clip and the DEV sequence is saved for review', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const viewer = page.locator('#viewer-canvas');
  // The viewer's hit and whiff outcomes of the same scene stay honest.
  await page.goto(`${origin}/animations.html?char=slider&id=sliderKneeJump&out=hit`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderKneeJump');
  await pauseViewerOnContact(page, 'sliderJumpingKnee-2');
  expect(await viewer.count(), 'the viewer canvas renders').toBe(1);
  await page.screenshot({ path: path.join(shots(), 'viewer-jumping-knee-hit.png'), fullPage: false });
  await page.locator('#viewer-side').click();
  await expect(viewer).toHaveAttribute('data-side', '-1');
  await expect(viewer).toHaveAttribute('data-sprite', 'sliderJumpingKnee-2');
  await page.screenshot({ path: path.join(shots(), 'viewer-jumping-knee-hit-left.png'), fullPage: false });

  await page.goto(`${origin}/animations.html?char=slider&id=sliderKneeJump&out=whiff`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderKneeJump');
  await pauseViewerOnContact(page, 'sliderJumpingKnee-2');
  await page.screenshot({ path: path.join(shots(), 'viewer-jumping-knee-whiff.png'), fullPage: false });

  // The same-camera sequence against the actual Boxer with the knee contact
  // boxes visible: the DEV fight stand with the hitbox overlay on. The dip,
  // the takeoff, the clearly airborne contact, the landing and the settled
  // stance give the GIF comparison its frames.
  await load(page, true);
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  await walkTo(page, 285);
  const before = await hp(page);
  await page.keyboard.press('KeyM');
  await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'sliderKneeJump');
  await waitFightCel(page, 'windup', '0');
  await page.screenshot({ path: path.join(shots(), 'fight-jumping-knee-dip.png'), fullPage: false });
  await waitFightCel(page, 'windup', '1');
  await page.clock.runFor(20);
  await page.screenshot({ path: path.join(shots(), 'fight-jumping-knee-takeoff.png'), fullPage: false });
  await waitFightCel(page, 'active', '2');
  await page.clock.runFor(20);
  expect(Number(await attr(page, 'player-y')), 'the filmed contact stays clearly airborne').toBeGreaterThan(0);
  await page.screenshot({ path: path.join(shots(), 'fight-jumping-knee-contact.png'), fullPage: false });
  await waitFightCel(page, 'recovery', '3');
  await page.clock.runFor(20);
  await page.screenshot({ path: path.join(shots(), 'fight-jumping-knee-land.png'), fullPage: false });
  await recover(page);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '0');
  await page.screenshot({ path: path.join(shots(), 'fight-jumping-knee-settled.png'), fullPage: false });
  for (let i = 0; i < 240 && await hp(page) === before; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the filmed press lands the airborne knee damage').toBe(before - 14);
  expect(errors).toEqual([]);
});
