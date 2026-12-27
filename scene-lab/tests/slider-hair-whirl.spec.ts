import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The Slider's Hair Whirl on the real routes (#975): the DEV fight stand starts
 * the registered clip from Forward → Back + Heavy, a clean hit yanks and spins
 * the defender, and control returns after the finite window. Both facings and a
 * Worker defender keep their own appearance. CPU selection stays #976.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-975');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hp = async (page: Page, seat: 'player' | 'worker' = 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

interface LedgerRecord {
  key: string; index?: number; id: string; pose?: string;
  runtime: string; runtime_sha256: string;
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-hair-whirl-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];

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

async function spaceForGrab(page: Page, away: string, toward: string): Promise<void> {
  if (await gap(page) < 300) {
    await page.keyboard.down(away);
    for (let i = 0; i < 80 && await gap(page) < 340; i++) await page.clock.runFor(60);
    await page.keyboard.up(away);
  }
  await walkTo(page, 320, toward);
}

async function chord(page: Page, forward: string, back: string): Promise<void> {
  await page.keyboard.down(forward);
  await page.clock.runFor(80);
  await page.keyboard.up(forward);
  await page.clock.runFor(40);
  await page.keyboard.down(back);
  await page.clock.runFor(40);
  await page.keyboard.press('KeyK');
  await page.clock.runFor(40);
  await page.keyboard.up(back);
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

async function recoverSlide(page: Page): Promise<void> {
  for (let i = 0; i < 240 && ((await attr(page, 'player-action')) !== '' || (await attr(page, 'transfer')) !== ''
    || (await attr(page, 'worker-reaction')) === 'down' || (await attr(page, 'worker-reaction')) === 'getup'
    || Number(await attr(page, 'worker-y')) > 0); i++) {
    await page.clock.runFor(20);
  }
  expect(await attr(page, 'player-action'), 'the slide recovers').toBe('');
  expect(await attr(page, 'transfer'), 'the transfer ends').toBe('');
}

async function waitAction(page: Page, kind: string, seat: 'player' | 'worker' = 'player'): Promise<void> {
  for (let i = 0; i < 40 && (await attr(page, `${seat}-action`)) !== kind; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`), `the chord starts ${kind}`).toBe(kind);
}

async function waitReaction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 80 && (await attr(page, `${seat}-reaction`)) === ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-reaction`), `${seat} enters the grab reaction`).not.toBe('');
}

async function waitControl(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 200 && ((await attr(page, `${seat}-reaction`)) !== '' || (await attr(page, `${seat === 'player' ? 'worker' : 'player'}-action`)) !== ''); i++) {
    await page.clock.runFor(20);
  }
  expect(await attr(page, `${seat}-reaction`), `${seat} control returns after the spin`).toBe('');
}

test('the certified runtime cels are served with the ledger hashes', async () => {
  test.skip(harness.previewBase === undefined, 'asset route');
  for (const record of ledger) {
    const url = `${origin}/${record.runtime.replace('scene-lab/public/', '')}`;
    const response = await fetch(url);
    expect(response.ok, url).toBe(true);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(createHash('sha256').update(bytes).digest('hex'), record.runtime).toBe(record.runtime_sha256);
  }
});

test('a DEV player-input Hair Whirl captures, yanks, spins and returns control on both facings and a Worker defender', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await load(page, 'slider', 'boxer');
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  await walkTo(page, 320, 'KeyD');
  const before = await hp(page);
  await chord(page, 'KeyD', 'KeyA');
  await waitAction(page, 'sliderHairWhirl');
  await page.screenshot({ path: path.join(shots(), 'fight-hair-whirl-reach.png'), fullPage: false });
  await waitReaction(page, 'worker');
  await page.screenshot({ path: path.join(shots(), 'fight-hair-whirl-yank.png'), fullPage: false });
  await page.clock.runFor(420);
  await page.screenshot({ path: path.join(shots(), 'fight-hair-whirl-spin.png'), fullPage: false });
  expect(await hp(page), 'the clean grab lands one damage result').toBe(before - 15);
  await waitControl(page, 'worker');
  await page.screenshot({ path: path.join(shots(), 'fight-hair-whirl-return.png'), fullPage: false });
  expect(await hp(page), 'the spin adds no extra damage').toBe(before - 15);

  await load(page, 'slider', 'boxer');
  await launch(page);
  await walkTo(page, 240, 'KeyD');
  const startOrder = Math.sign(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
  await kneeSlide(page, 'KeyA', 'KeyD');
  await waitAction(page, 'sliderKneeSlide');
  await recoverSlide(page);
  expect(Math.sign(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x'))),
    'the knee slide swaps the seats so Hair Whirl can face left').toBe(-startOrder);
  expect(await attr(page, 'player-facing'), 'the Slider turns toward the new side').toBe('-1');
  await spaceForGrab(page, 'KeyD', 'KeyA');
  const leftBefore = await hp(page);
  await chord(page, 'KeyA', 'KeyD');
  await waitAction(page, 'sliderHairWhirl');
  await waitReaction(page, 'worker');
  await page.clock.runFor(420);
  await page.screenshot({ path: path.join(shots(), 'fight-hair-whirl-left.png'), fullPage: false });
  await waitControl(page, 'worker');
  expect(await hp(page), 'the left-facing grab lands the same one damage').toBe(leftBefore - 15);

  await load(page, 'slider', 'worker');
  await launch(page);
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-valuemax', '240');
  await page.locator('#training-mode').check();
  await spaceForGrab(page, 'KeyA', 'KeyD');
  const workerBefore = await hp(page);
  await chord(page, 'KeyD', 'KeyA');
  await waitAction(page, 'sliderHairWhirl');
  await waitReaction(page, 'worker');
  await page.clock.runFor(420);
  await page.screenshot({ path: path.join(shots(), 'fight-hair-whirl-worker.png'), fullPage: false });
  await waitControl(page, 'worker');
  expect(await hp(page), 'the Worker defender takes the same grab damage').toBe(workerBefore - 15);
  expect(errors, 'the DEV fight records no page error').toEqual([]);
});
