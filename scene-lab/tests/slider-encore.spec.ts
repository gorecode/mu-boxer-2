import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The Slider's standing double-palm Encore on the real routes (#962): the DEV
 * fight stand starts the registered heavy from the plain keyboard Heavy press
 * at a distance where both jabs whiff and the committed step carries the
 * contact to the real Boxer, the drawn step travels the measured advance, and
 * the blow lands once and recovers. The Animation Viewer lists the exact clip
 * and renders it through the shipped manifest and pose registration, and the
 * same-camera hitbox sequence against the actual Boxer is saved for review.
 * The mirrored seat coverage rides the model tests.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-962');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

interface LedgerRecord {
  key: string; index?: number; id: string; pose?: string;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-encore-double-palm/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const poseRecords = ledger.filter(entry => entry.key === 'sliderEncore');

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

async function walkTo(page: Page, stop: number, key = 'KeyD'): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 120 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

async function recover(page: Page): Promise<void> {
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the heavy recovers').toBe('');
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

test('at the jab-whiff distance the Heavy reaches: the Encore travels the drawn step and lands once', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  // Both jabs whiff at this distance: their contact front (~215 world px)
  // cannot reach the standing Boxer, while the committed Encore step carries
  // its palm band (~283 world px) into the hurt envelope.
  await walkTo(page, 310);
  const farHp = await hp(page);
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the far Light starts the jab').toBe('sliderJabLeft');
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the far jab recovers').toBe('');
  expect(await hp(page), 'the far jab whiffs').toBe(farHp);

  await walkTo(page, 310);
  const start = Number(await attr(page, 'player-x'));
  await page.keyboard.press('KeyK');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the plain Heavy starts the Encore').toBe('sliderEncore');
  expect(Number(await attr(page, 'player-x')), 'the listening windup stays planted').toBe(start);
  const before = await hp(page);
  for (let i = 0; i < 240 && await hp(page) === before; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the double palm lands the full heavy damage').toBe(before - 16);
  const travel = Number(await attr(page, 'player-x')) - start;
  expect(travel, 'the runtime root travel matches the drawn step').toBeGreaterThanOrEqual(45);
  expect(travel, 'the step stays a short committed advance').toBeLessThanOrEqual(70);
  await recover(page);
  expect(errors).toEqual([]);

  // The same plain press repeats after the readable recovery.
  await walkTo(page, 310);
  const again = await hp(page);
  await page.keyboard.press('KeyK');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the recovered next press starts the heavy again').toBe('sliderEncore');
  for (let i = 0; i < 240 && await hp(page) === again; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the second Encore lands once more').toBe(again - 16);
  await recover(page);
});

test('the held Heavy answers once and recovers cleanly', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route');
  test.setTimeout(120_000);
  await load(page);
  await launch(page);
  await walkTo(page, 310);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the held Heavy starts one Encore').toBe('sliderEncore');
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'no second heavy starts from the held key').toBe('');
  await page.keyboard.up('KeyK');
  // The crouched attacker's press stays refused: the Down chord answers nothing
  // (the defender-side crouch duck lives in the model tests).
  const held = await hp(page);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await page.keyboard.press('KeyK');
  await page.clock.runFor(60);
  expect(await attr(page, 'player-action'), 'the crouched press answers nothing').toBe('');
  expect(await hp(page), 'nothing scores from the crouch').toBe(held);
  await page.keyboard.up('KeyS');
  await page.keyboard.up('KeyK');
});

test('the Animation Viewer renders the exact clip and the hitbox sequence is saved for review', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer route with canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/animations.html?char=slider&id=sliderEncore&out=hit`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderEncore');
  await expect(page.locator('#viewer-scene option[value="slider-jab-pair-lr"]')).toHaveCount(1);
  await page.waitForTimeout(2500);
  expect(await page.locator('canvas').count(), 'the viewer canvas renders').toBeGreaterThan(0);
  await page.screenshot({ path: path.join(shots(), 'viewer-encore-hit.png'), fullPage: false });

  // The whiff outcome of the same scene stays honest.
  await page.goto(`${origin}/animations.html?char=slider&id=sliderEncore&out=whiff`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderEncore');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(shots(), 'viewer-encore-whiff.png'), fullPage: false });

  // The same-camera sequence against the actual Boxer with the step and the
  // contact boxes visible: the DEV fight stand with the hitbox overlay on.
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: true, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-18T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('slider');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-18T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  await walkTo(page, 310);
  const beats: Array<[string, number]> = [
    ['listening', 60], ['step', 260], ['contact', 380], ['release', 480], ['recover', 700],
  ];
  await page.keyboard.press('KeyK');
  let elapsed = 0;
  for (const [name, at] of beats) {
    await page.clock.runFor(at - elapsed);
    elapsed = at;
    await page.screenshot({ path: path.join(shots(), `fight-encore-${name}.png`), fullPage: false });
  }
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the filmed sequence recovers').toBe('');
  expect(errors).toEqual([]);
});
