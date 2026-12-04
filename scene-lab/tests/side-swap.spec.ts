import { expect, test, type Page } from '@playwright/test';
import { button, installPad, press } from './gamepad-helpers.ts';

// The default 30s limit is inside the max measured on 2 CI workers.
test.setTimeout(60_000);

// Every test here checks commands, transfers, positions and HP through real keyboard, touch and pad input;
// no pixel or draw contracts, so the whole file uses the reduced raster.
const REDUCED = '?renderScale=0.25';

const num = async (page: Page, key: string) => Number(await page.locator('#arena').getAttribute(`data-${key}`));
async function begin(page: Page, training: boolean): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  if (training) await page.locator('#training-mode').check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await page.locator('#arena').focus();
}
async function walkRight(page: Page, milliseconds: number): Promise<void> {
  await page.keyboard.down('d'); await page.clock.runFor(milliseconds); await page.keyboard.up('d');
  await page.clock.runFor(120);
}
async function keyboardCommand(page: Page, back: 'left' | 'right', forward: 'left' | 'right'): Promise<void> {
  for (const key of [back, forward]) {
    await page.keyboard.press(key === 'right' ? 'd' : 'a');
    await page.clock.runFor(45);
  }
  await page.keyboard.press('n');
  await page.clock.runFor(20);
}
async function touchCommand(page: Page, back: 'left' | 'right', forward: 'left' | 'right'): Promise<void> {
  for (const key of [back, forward]) {
    await page.locator(`[data-input=${key}]`).tap();
    await page.clock.runFor(45);
  }
  await page.locator('[data-input=leadKick]').tap();
  await page.clock.runFor(20);
}
async function flight(page: Page, limit = 70): Promise<number> {
  let apex = 0;
  for (let i = 0; i < limit; i++) {
    await page.clock.runFor(20);
    apex = Math.max(apex, await num(page, 'worker-y'));
    if (!(await page.locator('#arena').getAttribute('data-transfer')) && i > 6) break;
  }
  return apex;
}
async function mirrored(page: Page): Promise<void> {
  const player = await num(page, 'player-x'), worker = await num(page, 'worker-x');
  expect(Math.sign(worker - player)).toBe(-1);
  expect(player - worker).toBeGreaterThan(190);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-facing', '-1');
  await expect(page.locator('#arena')).toHaveAttribute('data-worker-facing', '1');
}

test('heel slide throws the worker over in training and the mirrored command works on the other side', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await begin(page, true);
  const arena = page.locator('#arena'), touch = info.project.name === 'mobile';
  await walkRight(page, 850);
  expect(Math.sign(await num(page, 'worker-x') - await num(page, 'player-x'))).toBe(1);
  if (touch) await touchCommand(page, 'left', 'right'); else await keyboardCommand(page, 'left', 'right');
  await expect(arena).toHaveAttribute('data-player-action', 'heelSlide');
  await page.clock.runFor(140);
  await expect(arena).toHaveAttribute('data-transfer', 'worker');
  const apex = await flight(page);
  expect(apex).toBeGreaterThan(120);
  await expect(page.locator('#worker-hp')).toHaveText('220 / 240');
  await page.clock.runFor(900);
  await mirrored(page);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('heel-slide-swap.png') });
  if (touch) await touchCommand(page, 'right', 'left'); else await keyboardCommand(page, 'right', 'left');
  await expect(arena).toHaveAttribute('data-player-action', 'heelSlide');
  await page.clock.runFor(140);
  await expect(arena).toHaveAttribute('data-transfer', 'worker');
  const secondApex = await flight(page);
  expect(secondApex).toBeGreaterThan(120);
  await page.clock.runFor(1000);
  await expect(page.locator('#worker-hp')).toHaveText('200 / 240');
  await expect(arena).toHaveAttribute('data-player-facing', '1');
  await expect(arena).toHaveAttribute('data-worker-facing', '-1');
  expect(errors).toEqual([]);
});

test('the production pad adapter performs the throw after the swap on real relative directions', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'the emulated pad is desktop-scoped');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await installPad(page);
  await page.goto(`./fight.html${REDUCED}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  await page.locator('#training-mode').check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await press(page, 0);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-pad', 'ready');
  await button(page, 15, true);
  for (let i = 0; i < 30 && Math.abs(await num(page, 'worker-x') - await num(page, 'player-x')) > 380; i++) await page.clock.runFor(60);
  await button(page, 15, false);
  await page.clock.runFor(120);
  await button(page, 14, true); await button(page, 14, false);
  await page.clock.runFor(20);
  await button(page, 15, true); await button(page, 15, false);
  await button(page, 1, true); await button(page, 1, false);
  await page.clock.runFor(20);
  await expect(arena).toHaveAttribute('data-player-action', 'heelSlide');
  await page.clock.runFor(140);
  await expect(arena).toHaveAttribute('data-transfer', 'worker');
  expect(await flight(page)).toBeGreaterThan(120);
  await expect(page.locator('#worker-hp')).toHaveText('220 / 240');
  await page.clock.runFor(900);
  await mirrored(page);
  await button(page, 15, true); await button(page, 15, false);
  await page.clock.runFor(20);
  await button(page, 14, true); await button(page, 14, false);
  await button(page, 1, true); await button(page, 1, false);
  await page.clock.runFor(20);
  await expect(arena).toHaveAttribute('data-player-action', 'heelSlide');
  await page.clock.runFor(140);
  await expect(arena).toHaveAttribute('data-transfer', 'worker');
  expect(await flight(page)).toBeGreaterThan(120);
  await page.clock.runFor(1000);
  await expect(page.locator('#worker-hp')).toHaveText('200 / 240');
  expect(errors).toEqual([]);
});

test('a real command starts the slide in a regular fight without duplicated damage', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await begin(page, false);
  const arena = page.locator('#arena');
  // The sliding thrust reaches a closer approach; start the command before it connects.
  await walkRight(page, 650);
  await keyboardCommand(page, 'left', 'right');
  await expect(arena).toHaveAttribute('data-player-action', 'heelSlide');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  const hp = await page.locator('#worker-hp').textContent();
  expect(['220 / 240', '240 / 240']).toContain(hp);
  expect(errors).toEqual([]);
});
