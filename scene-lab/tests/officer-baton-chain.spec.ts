import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's linked baton return (#655) on the real hosts: the versus
 * two-human mirror gives both facings and real keyboard presses on the fake
 * clock; the DEV animation viewer plays the return clip in all three contact
 * outcomes. The second press is the ordinary Heavy button — no new command or
 * device mapping — and every assertion reads the authoritative arena
 * diagnostics.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());
const gap = async (page: Page): Promise<number> => (await num(page, 'worker-x')) - (await num(page, 'player-x'));

const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, difficulty: 'warmup',
  dev: { showHitboxes: false, combatCameraEnabled: false },
});

async function openMirror(page: Page): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'officer-officer');
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

async function tapKey(page: Page, code: string): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(40);
  await page.keyboard.up(code);
  await page.clock.runFor(40);
}

/** Walks P1 forward until the pair is inside the chain's close band. */
async function closeToPairRange(page: Page, target = 330): Promise<void> {
  for (let i = 0; i < 80 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  // The walk bursts are forward taps: let the shared double-forward window
  // expire so the next plain Heavy keeps its standalone single (#734).
  await page.clock.runFor(320);
  expect(await gap(page), 'P1 walked inside the chain band').toBeLessThanOrEqual(target + 1);
}

async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 80 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(25);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

async function waitForAction(page: Page, seat: 'player' | 'worker', action: string): Promise<void> {
  for (let i = 0; i < 100 && (await attr(page, `${seat}-action`)) !== action; i++) await page.clock.runFor(10);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, action);
}

async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

test('the linked pair from both keyboard facings: single, return, no third link', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // One Heavy press produces the single and nothing else.
  await closeToPairRange(page);
  const beforeSingle = await hp(page, 'worker');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await page.clock.runFor(240);
  await expect(arena(page)).toHaveAttribute('data-worker-reaction', 'heavy');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(beforeSingle - 20);
  await canvasShot(page, info, 'p1-single');

  // The pair: a second Heavy during the first swing continues into the return.
  await closeToPairRange(page);
  const beforePair = await hp(page, 'worker');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyK');
  await waitForAction(page, 'player', 'batonReturn');
  await page.clock.runFor(30);
  expect([24, 25, 26]).toContain(await num(page, 'player-pose'));
  await canvasShot(page, info, 'p1-turn');
  await page.clock.runFor(120);
  await canvasShot(page, info, 'p1-return-contact');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'both contacts of the pair land').toBe(beforePair - 40);
  await canvasShot(page, info, 'p1-stow');

  // A third press during the return cannot create a third link.
  await closeToPairRange(page);
  const beforeThird = await hp(page, 'worker');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyK');
  await waitForAction(page, 'player', 'batonReturn');
  await tapKey(page, 'KeyK');
  const seen = new Set<string>();
  for (let i = 0; i < 80; i++) {
    seen.add(await attr(page, 'player-action'));
    await page.clock.runFor(10);
  }
  await finishAction(page, 'player');
  expect(seen.has('batonReturn'), 'the return is the last link').toBe(true);
  expect(seen.has('baton'), 'the third press does not start a new branch inside the pair').toBe(false);
  expect(await hp(page, 'worker')).toBe(beforeThird - 40);

  // After recovery a fresh Heavy starts the standalone single, not the return.
  await closeToPairRange(page);
  const beforeLate = await hp(page, 'worker');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await page.clock.runFor(80);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(beforeLate - 20);

  // The mirrored left-facing seat: the same real Heavy press links the same pair.
  await closeToPairRange(page);
  const beforeP2 = await hp(page, 'player');
  await tapKey(page, 'Numpad9');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'baton');
  await page.clock.runFor(120);
  await tapKey(page, 'Numpad9');
  await waitForAction(page, 'worker', 'batonReturn');
  expect([24, 25, 26]).toContain(await num(page, 'worker-pose'));
  await canvasShot(page, info, 'p2-turn');
  await page.clock.runFor(240);
  await expect(arena(page)).toHaveAttribute('data-player-reaction', 'heavy');
  await finishAction(page, 'worker');
  expect(await hp(page, 'player'), 'the mirrored pair lands both contacts').toBe(beforeP2 - 40);
  await canvasShot(page, info, 'p2-return');

  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the return clip in hit, block and whiff', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=batonReturn`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:batonReturn:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officer-2[4-6]/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
  await page.locator('#viewer-outcome').selectOption('block');
  await expect(frame).toHaveAttribute('data-scene', 'officer:batonReturn:block');
  await page.locator('#viewer-outcome').selectOption('whiff');
  await expect(frame).toHaveAttribute('data-scene', 'officer:batonReturn:whiff');
  expect(info.project.name).toBe('desktop');
});
