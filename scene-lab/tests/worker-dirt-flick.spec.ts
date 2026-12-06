import { expect, test, type Page } from '@playwright/test';

/**
 * Production acceptance of the worker dirt flick (#261): the real page, real
 * keyboard input and the AI brain on street difficulty. The AI scenario runs on
 * the full raster so the saved frames show the actual sprites; logic-only
 * scenarios use the reduced raster.
 */
const REDUCED = '?renderScale=0.25';

async function begin(page: Page, query = REDUCED, training = false): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-04T09:00:00Z') });
  await page.goto(`./fight.html${query}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-04T10:00:00Z'));
  if (training) await page.locator('#training-mode').check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
}
const num = async (page: Page, key: string): Promise<number> => Number(await page.locator('#arena').getAttribute(`data-${key}`) ?? NaN);
const hp = async (page: Page, who: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${who}-hp`).textContent())?.split('/')[0]?.trim());
const attr = (page: Page, key: string) => page.locator('#arena').getAttribute(`data-${key}`);
async function untilAttr(page: Page, key: string, matches: (value: string) => boolean, ms = 8000): Promise<string> {
  let value = (await attr(page, key)) ?? '';
  for (let i = 0; i < ms / 25 && !matches(value); i++) {
    await page.clock.runFor(25);
    value = (await attr(page, key)) ?? '';
  }
  expect(matches(value), `data-${key} = "${value}"`).toBe(true);
  return value;
}
/**
 * Walks the player into the policy's throw band and closes the first waiting
 * window by real movement, so the second waiting window throws while the
 * worker is still free (before the legacy response spin preempts the answer).
 */
async function stageThrowRange(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  await arena.focus();
  await page.keyboard.down('d');
  await page.clock.runFor(350);
  await page.keyboard.up('d');
  await page.clock.runFor(60);
}

test('street AI throws at a waiting range, the clod flies and stuns the face, the worker pursues into an old strike', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await begin(page, '');
  const arena = page.locator('#arena');
  await stageThrowRange(page);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  // The brain digs, and the clod leaves exactly once at the release key.
  await untilAttr(page, 'worker-action', value => value === 'dirtFlick', 4000);
  await expect(arena).toHaveAttribute('data-worker-cel', /windup|active|recovery/);
  await untilAttr(page, 'clods', value => value === '1', 4000);
  expect(await hp(page, 'player')).toBe(200);
  const x0 = await num(page, 'clod-x');
  await page.clock.runFor(120);
  expect(await num(page, 'clod-x')).toBeLessThan(x0);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('01-clod-flight.png') });
  // The face stun lands with its owner-readable effect; damage is the small clod hit.
  await untilAttr(page, 'face-stun', value => value.length > 0, 3000);
  expect(await hp(page, 'player')).toBe(196);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('02-face-hit.png') });
  await untilAttr(page, 'clods', value => value === '0', 3000);
  // The confirmed outcome turns into a fast approach and an attempt of an existing strike.
  const x = await num(page, 'worker-x');
  await untilAttr(page, 'worker-x', value => Number(value) < x - 120, 3000);
  await untilAttr(page, 'worker-action', value => ['shove', 'poke', 'sweep', 'overhead', 'lowHigh', 'spin', 'thrust'].includes(value), 4000);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('03-pursue-strike.png') });
  // The player recovers control after the effect: real counters land within a few tries.
  await page.clock.runFor(600);
  for (let attempt = 0; attempt < 6 && await hp(page, 'worker') >= 240; attempt++) {
    await page.keyboard.press('j');
    await page.clock.runFor(500);
  }
  expect(await hp(page, 'worker')).toBeLessThan(240);
  expect(errors).toEqual([]);
});

test('a held standing block consumes the clod without face stun or health loss', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await begin(page);
  await stageThrowRange(page);
  await untilAttr(page, 'worker-action', value => value === 'dirtFlick', 4000);
  await page.keyboard.down('l');
  await untilAttr(page, 'clods', value => value === '1', 4000);
  await untilAttr(page, 'clods', value => value === '0', 4000);
  expect(await attr(page, 'face-stun')).toBe('');
  expect(await hp(page, 'player')).toBe(200);
  expect(await num(page, 'player-guard')).toBeLessThan(100);
  await page.keyboard.up('l');
  expect(errors).toEqual([]);
});

test('training editor previews the ranged move with the full clod path and the shared face outcome', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await begin(page, REDUCED, true);
  const arena = page.locator('#arena');
  await page.locator('#edit-attack').selectOption('dirtFlick');
  await expect(arena).toHaveAttribute('data-worker-action', 'dirtFlick');
  await expect(page.locator('#hitboxes')).toBeChecked();
  // The staged pair stands at the ranged marks; the preview freezes the fight,
  // so the run resumes first and then the clod flies the whole path into the face zone.
  await page.locator('#training-freeze').click();
  await untilAttr(page, 'clods', value => value === '1', 4000);
  const x0 = await num(page, 'clod-x');
  await page.clock.runFor(150);
  expect(await num(page, 'clod-x')).toBeLessThan(x0);
  await untilAttr(page, 'clods', value => value === '0', 4000);
  await expect(arena).toHaveAttribute('data-face-stun', /0\.\d+/);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('04-editor-preview.png') });
  // A fresh preview re-freezes the scene; the ranged active cel keeps its zone inputs disabled.
  await page.locator('#edit-phase').selectOption('2');
  await expect(page.locator('#edit-left')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('the animation viewer lists the integrated move and plays the flight without page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('./animations.html?char=worker&id=dirtFlick&outcome=hit');
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 20000 });
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-scene', 'worker:dirtFlick:hit');
  await expect(page.locator('#viewer-scene')).toHaveValue('dirtFlick');
  // The scene covers the flight: it runs past the action length before looping.
  const steps = Number(await page.locator('#viewer-canvas').getAttribute('data-total'));
  expect(steps * 1000 / 120).toBeGreaterThan(1.2);
  await page.clock.install({ time: new Date('2026-12-04T09:00:00Z') });
  await page.clock.runFor(3000);
  expect(errors).toEqual([]);
});
