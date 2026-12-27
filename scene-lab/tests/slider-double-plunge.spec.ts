import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The Slider's Double Plunge on the real routes (#979): the DEV fight stand
 * starts the registered clip from Forward → Forward + Lead Kick, the aim and
 * the two-dagger thrust stay airborne, and the landing is a separate plant.
 * Both facings keep the same registration. The named slider policy selects it under #980.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-979');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

interface LedgerRecord {
  key?: string; index?: number; id?: string; pose?: string;
  runtime?: string; runtime_sha256?: string;
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-double-plunge-v4/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const poseRecords = ledger.filter(entry => entry.key === 'sliderDoublePlunge');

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

async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 160 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

async function chord(page: Page, forward: string): Promise<void> {
  await page.keyboard.down(forward);
  await page.clock.runFor(80);
  await page.keyboard.up(forward);
  await page.clock.runFor(40);
  await page.keyboard.down(forward);
  await page.clock.runFor(40);
  await page.keyboard.press('KeyN');
  await page.clock.runFor(40);
  await page.keyboard.up(forward);
}

async function kneeSlide(page: Page, back: string, forward: string): Promise<void> {
  await page.keyboard.down(back);
  await page.clock.runFor(80);
  await page.keyboard.up(back);
  await page.clock.runFor(40);
  await page.keyboard.down(forward);
  await page.clock.runFor(40);
  await page.keyboard.press('KeyN');
  await page.clock.runFor(40);
  await page.keyboard.up(forward);
}

async function waitAction(page: Page, kind: string): Promise<void> {
  for (let i = 0; i < 40 && (await attr(page, 'player-action')) !== kind; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), `the chord starts ${kind}`).toBe(kind);
}

async function waitAirborne(page: Page): Promise<void> {
  for (let i = 0; i < 80 && Number(await attr(page, 'player-y')) <= 0; i++) await page.clock.runFor(20);
  expect(Number(await attr(page, 'player-y')), 'the takeoff lifts both boots').toBeGreaterThan(0);
}

async function waitContact(page: Page, before: number): Promise<void> {
  for (let i = 0; i < 80 && await hp(page) === before; i++) await page.clock.runFor(20);
  expect(await hp(page), 'the airborne thrust lands one damage result').toBe(before - 16);
  expect(Number(await attr(page, 'player-y')), 'both boots stay clear of the floor at contact').toBeGreaterThan(0);
}

async function recover(page: Page): Promise<void> {
  for (let i = 0; i < 240 && ((await attr(page, 'player-action')) !== '' || Number(await attr(page, 'player-y')) > 0); i++) {
    await page.clock.runFor(20);
  }
  expect(await attr(page, 'player-action'), 'the plunge recovers').toBe('');
  expect(Number(await attr(page, 'player-y')), 'the landing plants both boots').toBe(0);
}

test('the certified runtime cels are served with the ledger hashes', async () => {
  test.skip(harness.previewBase === undefined, 'asset route');
  for (const record of poseRecords) {
    const url = `${origin}/${record.runtime!.replace('scene-lab/public/', '')}`;
    const response = await fetch(url);
    expect(response.ok, url).toBe(true);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(createHash('sha256').update(bytes).digest('hex'), record.runtime).toBe(record.runtime_sha256);
  }
});

test('a DEV player-input Double Plunge aims, strikes airborne and lands on both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await load(page, 'slider', 'boxer');
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  await walkTo(page, 520, 'KeyD');
  const before = await hp(page);
  await chord(page, 'KeyD');
  await waitAction(page, 'sliderDoublePlunge');
  await page.screenshot({ path: path.join(shots(), 'fight-double-plunge-prep.png'), fullPage: false });
  await waitAirborne(page);
  await page.clock.runFor(180);
  await page.screenshot({ path: path.join(shots(), 'fight-double-plunge-aim.png'), fullPage: false });
  await waitContact(page, before);
  await page.screenshot({ path: path.join(shots(), 'fight-double-plunge-hit.png'), fullPage: false });
  await recover(page);
  await page.screenshot({ path: path.join(shots(), 'fight-double-plunge-land.png'), fullPage: false });
  expect(await hp(page), 'the landing adds no extra damage').toBe(before - 16);

  await load(page, 'slider', 'boxer');
  await launch(page);
  await walkTo(page, 240, 'KeyD');
  const startOrder = Math.sign(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
  await kneeSlide(page, 'KeyA', 'KeyD');
  await waitAction(page, 'sliderKneeSlide');
  for (let i = 0; i < 240 && ((await attr(page, 'player-action')) !== '' || (await attr(page, 'transfer')) !== ''); i++) {
    await page.clock.runFor(20);
  }
  expect(Math.sign(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x'))),
    'the knee slide swaps the seats so Double Plunge can face left').toBe(-startOrder);
  expect(await attr(page, 'player-facing'), 'the Slider turns toward the new side').toBe('-1');
  if (await gap(page) < 480) {
    await page.keyboard.down('KeyD');
    for (let i = 0; i < 80 && await gap(page) < 520; i++) await page.clock.runFor(60);
    await page.keyboard.up('KeyD');
  }
  await walkTo(page, 520, 'KeyA');
  const leftBefore = await hp(page);
  await chord(page, 'KeyA');
  await waitAction(page, 'sliderDoublePlunge');
  await waitAirborne(page);
  await waitContact(page, leftBefore);
  await page.screenshot({ path: path.join(shots(), 'fight-double-plunge-left.png'), fullPage: false });
  await recover(page);
  expect(await hp(page), 'the left-facing thrust lands the same one damage').toBe(leftBefore - 16);
  expect(errors, 'the DEV fight records no page error').toEqual([]);
});
