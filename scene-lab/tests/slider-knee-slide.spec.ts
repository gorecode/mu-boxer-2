import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The Slider's Underfoot knee slide on the real routes (#973): the DEV fight
 * stand starts the registered clip from Back → Forward + Lead Kick, a clean
 * hit transfers the Boxer over the moving Slider, sparks ride the scrape, and
 * a fresh mirrored chord after wake-up slides back. The Animation Viewer lists
 * the exact clip. CPU selection stays #974; the mirrored seat also rides the
 * model tests.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-973');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));
const order = async (page: Page): Promise<number> => Math.sign(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));

interface LedgerRecord {
  key: string; index?: number; id: string; pose?: string;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-knee-slide-v2/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const poseRecords = ledger.filter(entry => entry.key === 'sliderKneeSlide');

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

async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 160 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

async function chord(page: Page, back: string, forward: string): Promise<void> {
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

async function waitTransfer(page: Page): Promise<void> {
  for (let i = 0; i < 80 && (await attr(page, 'transfer')) === ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'transfer'), 'the clean hit starts the transfer').not.toBe('');
  for (let i = 0; i < 40 && Number(await attr(page, 'worker-y')) < 80; i++) await page.clock.runFor(20);
  expect(Number(await attr(page, 'worker-y')), 'the victim rises over the moving Slider').toBeGreaterThan(80);
}

async function waitCross(page: Page, startOrder: number): Promise<void> {
  await waitTransfer(page);
  for (let i = 0; i < 40 && await order(page) === startOrder; i++) await page.clock.runFor(20);
  expect(await order(page), 'the victim crosses behind the moving Slider').toBe(-startOrder);
}

async function pauseViewerOnContact(page: Page): Promise<void> {
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  if (!(await page.locator('#viewer-settings').evaluate(node => (node as HTMLDetailsElement).open))) {
    await page.locator('#viewer-settings summary').click();
  }
  await page.locator('#viewer-speed').selectOption('0.25');
  if (await page.locator('#viewer-loop').isChecked()) await page.locator('#viewer-loop').uncheck();
  await page.locator('#viewer-restart').click();
  await expect(frame).toHaveAttribute('data-sprite', 'sliderKneeSlide-0', { timeout: 10_000 });
  if ((await frame.getAttribute('data-playing')) === 'true') await page.locator('#viewer-play').click();
  await expect(frame).toHaveAttribute('data-playing', 'false');
  for (let i = 0; i < 12 && (await frame.getAttribute('data-sprite')) !== 'sliderKneeSlide-2'; i++) {
    await page.locator('#viewer-forward').click();
  }
  await expect(frame).toHaveAttribute('data-sprite', 'sliderKneeSlide-2');
}

async function recover(page: Page): Promise<void> {
  for (let i = 0; i < 240 && ((await attr(page, 'player-action')) !== '' || (await attr(page, 'transfer')) !== ''
    || (await attr(page, 'worker-reaction')) === 'down' || (await attr(page, 'worker-reaction')) === 'getup'
    || Number(await attr(page, 'worker-y')) > 0); i++) {
    await page.clock.runFor(20);
  }
  expect(await attr(page, 'player-action'), 'the slide recovers').toBe('');
  expect(await attr(page, 'transfer'), 'the transfer ends').toBe('');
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

test('consecutive clean slides exchange sides and the Animation Viewer renders the exact clip', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const viewer = page.locator('#viewer-canvas');
  await page.goto(`${origin}/animations.html?char=slider&id=sliderKneeSlide&out=hit`);
  await expect(page.locator('#viewer-scene')).toHaveValue('sliderKneeSlide');
  await pauseViewerOnContact(page);
  await page.screenshot({ path: path.join(shots, 'viewer-knee-slide-hit.png'), fullPage: false });
  await page.locator('#viewer-side').click();
  await expect(viewer).toHaveAttribute('data-side', '-1');
  await expect(viewer).toHaveAttribute('data-sprite', 'sliderKneeSlide-2');
  await page.screenshot({ path: path.join(shots, 'viewer-knee-slide-hit-left.png'), fullPage: false });

  await load(page);
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'slider');
  await walkTo(page, 240, 'KeyD');
  const startOrder = await order(page);
  const before = await hp(page);
  await chord(page, 'KeyA', 'KeyD');
  await waitAction(page, 'sliderKneeSlide');
  await page.screenshot({ path: path.join(shots, 'fight-knee-slide-drive.png'), fullPage: false });
  for (let i = 0; i < 40 && (await attr(page, 'player-cel')) !== 'active'; i++) await page.clock.runFor(10);
  await page.screenshot({ path: path.join(shots, 'fight-knee-slide-scrape.png'), fullPage: false });
  await waitCross(page, startOrder);
  await page.screenshot({ path: path.join(shots, 'fight-knee-slide-transfer.png'), fullPage: false });
  expect(await hp(page), 'the clean slide lands the knockdown damage').toBe(before - 20);
  await recover(page);
  expect(await order(page), 'the first slide swaps the sides').toBe(-startOrder);
  await page.screenshot({ path: path.join(shots, 'fight-knee-slide-swapped.png'), fullPage: false });

  const afterFirst = await hp(page);
  const facing = await attr(page, 'player-facing');
  expect(facing, 'the Slider turns toward the new side').toBe('-1');
  await walkTo(page, 240, 'KeyA');
  await chord(page, 'KeyD', 'KeyA');
  await waitAction(page, 'sliderKneeSlide');
  await page.screenshot({ path: path.join(shots, 'fight-knee-slide-return-drive.png'), fullPage: false });
  await waitCross(page, -startOrder);
  await page.screenshot({ path: path.join(shots, 'fight-knee-slide-return-transfer.png'), fullPage: false });
  expect(await hp(page), 'the return slide lands a second knockdown').toBe(afterFirst - 20);
  await recover(page);
  expect(await order(page), 'the return slide restores the original sides').toBe(startOrder);
  await page.screenshot({ path: path.join(shots, 'fight-knee-slide-returned.png'), fullPage: false });
  expect(errors).toEqual([]);
});

test('the mirrored start slides left first and still exchanges sides', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await launch(page);
  await walkTo(page, 240, 'KeyD');
  const startOrder = await order(page);
  await chord(page, 'KeyA', 'KeyD');
  await waitAction(page, 'sliderKneeSlide');
  await waitTransfer(page);
  await recover(page);
  expect(await order(page)).toBe(-startOrder);
  expect(await attr(page, 'player-facing')).toBe('-1');
  const mirroredOrder = await order(page);
  await walkTo(page, 240, 'KeyA');
  const before = await hp(page);
  await chord(page, 'KeyD', 'KeyA');
  await waitAction(page, 'sliderKneeSlide');
  await page.screenshot({ path: path.join(shots, 'fight-knee-slide-mirrored-start.png'), fullPage: false });
  await waitTransfer(page);
  expect(await hp(page)).toBe(before - 20);
  await recover(page);
  expect(await order(page), 'the mirrored start still swaps').toBe(-mirroredOrder);
  expect(errors).toEqual([]);
});
