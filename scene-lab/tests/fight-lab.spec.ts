import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

// The freeze/step, after-hit dummy and corner-jab tests check model state only and use the reduced raster;
// the cel editor test compares canvas pixels and stays on the full raster.
const REDUCED = '?renderScale=0.25';

async function begin(page: Page, query = ''): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`./fight.html${query}`); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'true');
}
const num = async (page: Page, key: string) => Number(await page.locator('#arena').getAttribute(`data-${key}`));

test('training freezes, steps exactly once, restores detached moments and slows the simulation', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page, REDUCED); const arena = page.locator('#arena');
  await page.locator('#training-panel summary').focus(); await page.keyboard.press('Space');
  await expect(page.locator('#training-panel')).toHaveJSProperty('open', false);
  await page.keyboard.press('Space'); await expect(page.locator('#training-panel')).toHaveJSProperty('open', true);
  await page.clock.runFor(100); expect(await num(page, 'player-y')).toBe(0);
  await expect(page.locator('#training-load')).toBeDisabled();
  await page.locator('#training-dummy').selectOption('guard');
  await page.locator('#training-freeze').click(); const time = await num(page, 'time');
  await page.clock.runFor(1000); expect(await num(page, 'time')).toBe(time);
  await page.keyboard.press('j'); await page.locator('#training-step').click();
  expect(await num(page, 'time')).toBeCloseTo(time + 1/120, 8);
  await expect(arena).toHaveAttribute('data-player-action', 'jab');
  await page.locator('#training-step').click(); const savedTime = await num(page, 'time'), savedAction = await num(page, 'player-action-time');
  await page.locator('#training-save').click(); await expect(page.locator('#training-load')).toBeEnabled();
  const x = await num(page, 'player-x'); await page.locator('#training-freeze').click();
  await page.keyboard.down('d'); await page.clock.runFor(1100); await page.keyboard.up('d');
  expect(await num(page, 'player-x')).toBeGreaterThan(x + 100);
  await page.locator('#training-dummy').selectOption('idle');
  await page.keyboard.down('d'); await page.locator('#training-load').click(); await page.keyboard.up('d');
  await expect(page.locator('#training-dummy')).toHaveValue('guard');
  expect(await num(page, 'time')).toBe(savedTime); expect(await num(page, 'player-x')).toBe(x);
  expect(await num(page, 'player-action-time')).toBe(savedAction); await expect(arena).toHaveAttribute('data-frozen', 'true');
  await page.locator('#training-freeze').click(); await page.clock.runFor(700); expect(await num(page, 'player-x')).toBe(x);
  await page.locator('#training-speed').selectOption('0.25'); const before = await num(page, 'time');
  await arena.focus(); await page.keyboard.down('d'); await page.clock.runFor(400); await page.keyboard.up('d');
  expect(await num(page, 'time') - before).toBeCloseTo(.1, 2);
  expect(await num(page, 'player-x') - x).toBeGreaterThan(25); expect(await num(page, 'player-x') - x).toBeLessThan(45);
  await expect(page.locator('#timer')).toHaveText('90');
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).uncheck();
  await expect(page.locator('#training-panel')).toBeHidden(); await page.clock.runFor(1900);
  await expect(arena).toHaveAttribute('data-training', 'false'); expect(await num(page, 'time')).toBeGreaterThan(.2);
  expect(errors).toEqual([]);
});

test('cel editor changes real poses and contact, validates inputs, drags zones and exports JSON', async ({ page }, info) => {
  await begin(page); const arena = page.locator('#arena');
  await page.locator('#edit-phase').selectOption('1'); await expect(arena).toHaveAttribute('data-frozen', 'true');
  await expect(arena).toHaveAttribute('data-player-cel', 'active');
  const original = await arena.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await page.locator('#edit-pose').fill('7'); await page.locator('#edit-pose').press('Tab');
  expect(await arena.evaluate((c: HTMLCanvasElement) => c.toDataURL())).not.toBe(original);
  await page.locator('#edit-pose').fill('28'); await page.locator('#edit-pose').press('Tab');
  await expect(page.locator('#training-status')).toContainText('Недопустимые'); await expect(page.locator('#edit-pose')).toHaveValue('7');
  await page.locator('#edit-phase').selectOption('0'); await page.locator('#edit-duration').fill('0'); await page.locator('#edit-duration').press('Tab');
  await expect(page.locator('#edit-duration')).toHaveValue('80');
  await page.locator('#edit-duration').fill('200'); await page.locator('#edit-duration').press('Tab');
  await expect(arena).toHaveAttribute('data-player-cel', 'windup');
  await page.locator('#edit-phase').selectOption('1');
  await page.locator('#edit-left').fill('400'); await page.locator('#edit-left').press('Tab'); await expect(page.locator('#edit-left')).toHaveValue('55');
  await arena.scrollIntoViewIfNeeded(); const r = (await arena.boundingBox())!;
  const width = Math.min(r.width, r.height * 16/9), height = width * 9/16;
  const x = r.x + (r.width - width)/2 + 703 * width/1600, y = r.y + (r.height - height)/2 + 355 * height/900;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 68 * width/1600, y, { steps: 3 }); await page.mouse.up();
  await expect(page.locator('#edit-right')).toHaveValue('205');
  await page.locator('#training-step').click(); await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  const downloadPromise = page.waitForEvent('download'); await page.locator('#edit-export').click(); const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('mu-boxer-moves.json');
  const data = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(data.kind).toBe('mu-boxer-moves'); expect(data.version).toBe(2);
  expect(data.moves.jab.topology.phases).toEqual(['windup', 'active', 'settle', 'recovery']);
  expect(data.moves.jab.cels[0].duration).toBe(.2); expect(data.moves.jab.cels[1].hit[0].right).toBe(205);
  expect(data.moves.jab.cels[0].hurt).toBeUndefined();
  await page.locator('#edit-defaults').click(); await expect(page.locator('#edit-right')).toHaveValue('273');
  await page.locator('#training-step').click(); await expect(page.locator('#worker-hp')).toHaveText('231 / 240');
  await page.screenshot({ path: info.outputPath('fight-training.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#edit-attack').selectOption('poke'); await expect(arena).toHaveAttribute('data-worker-cel', 'active');
  await arena.scrollIntoViewIfNeeded(); const workerRect = (await arena.boundingBox())!;
  const ww = Math.min(workerRect.width, workerRect.height * 16/9), wh = ww * 9/16;
  const wx = workerRect.x + (workerRect.width - ww)/2 + 745 * ww/1600, wy = workerRect.y + (workerRect.height - wh)/2 + 450 * wh/900;
  await page.mouse.move(wx, wy); await page.mouse.down(); await page.mouse.move(wx + 60 * ww/1600, wy, { steps: 3 }); await page.mouse.up();
  await expect(page.locator('#edit-right')).toHaveValue('195'); await page.locator('#training-step').click();
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await page.locator('#edit-defaults').click(); await page.locator('#training-step').click(); await expect(page.locator('#player-hp')).toHaveText('187 / 200');
});

test('after-hit dummy accepts a close true combo, blocks a gap, and backdash works through real controls', async ({ page }) => {
  await begin(page, REDUCED); const arena = page.locator('#arena');
  await page.locator('#training-dummy').selectOption('after-hit'); await arena.focus();
  await page.keyboard.down('d'); await page.clock.runFor(1500); await page.keyboard.up('d');
  expect(await num(page, 'worker-x') - await num(page, 'player-x')).toBeLessThan(220);
  await page.keyboard.press('j'); await page.clock.runFor(130); await expect(page.locator('#worker-hp')).toHaveText('231 / 240');
  await page.locator('#training-save').click();
  await page.keyboard.press('k'); await page.clock.runFor(310); await expect(arena).toHaveAttribute('data-combo', '2');
  const upperX = await num(page, 'player-x');
  await page.keyboard.down('s'); await page.keyboard.press('k'); await page.keyboard.up('s'); await page.clock.runFor(340);
  expect(await num(page, 'player-x')).toBe(upperX);
  await expect(arena).toHaveAttribute('data-combo', '3'); await expect(page.locator('#worker-hp')).toHaveText('196 / 240'); await expect(arena).toHaveAttribute('data-gap', 'false');
  await page.locator('#training-load').click(); await page.locator('#training-freeze').click(); await page.clock.runFor(900);
  await page.keyboard.down('d');
  for (let i = 0; i < 30 && await num(page, 'worker-x') - await num(page, 'player-x') > 205; i++) await page.clock.runFor(20);
  await page.keyboard.up('d'); expect(await num(page, 'worker-x') - await num(page, 'player-x')).toBeLessThanOrEqual(210);
  await page.keyboard.down('s'); await page.keyboard.press('j'); await page.keyboard.up('s'); await page.clock.runFor(220); await expect(arena).toHaveAttribute('data-gap', 'true');
  await expect(page.locator('#training-stats')).toContainText('ЕСТЬ РАЗРЫВ'); await expect(page.locator('#worker-hp')).toHaveText('231 / 240');
  await page.clock.runFor(500); const x = await num(page, 'player-x');
  await page.keyboard.press('u'); await page.clock.runFor(100); expect(await num(page, 'player-x')).toBeLessThan(x - 20); expect(await num(page, 'player-dodge')).toBeGreaterThan(0);
  await page.locator('#training-health').click(); await expect(page.locator('#worker-hp')).toHaveText('240 / 240'); await expect(arena).toHaveAttribute('data-gap', 'false');
});

test('repeated corner jabs can be blocked instead of trapping the dummy in an endless combo', async ({ page }) => {
  await begin(page, REDUCED); const arena = page.locator('#arena');
  await page.locator('#training-dummy').selectOption('after-hit'); await arena.focus();
  await page.keyboard.down('d'); await page.clock.runFor(4000); await page.keyboard.up('d');
  expect(await num(page, 'worker-x')).toBeCloseTo(1385, 1);
  expect(await num(page, 'worker-x') - await num(page, 'player-x')).toBeCloseTo(140, 1);
  await page.keyboard.press('j'); await page.clock.runFor(130); await expect(page.locator('#worker-hp')).toHaveText('231 / 240');
  await page.clock.runFor(300); await page.keyboard.press('j'); await page.clock.runFor(180);
  await expect(page.locator('#worker-hp')).toHaveText('231 / 240'); await expect(arena).toHaveAttribute('data-gap', 'true');
  await expect(page.locator('#training-stats')).toContainText('ЕСТЬ РАЗРЫВ');
  await expect(page.locator('#worker-guard')).toHaveAttribute('aria-valuenow', '78');
});
