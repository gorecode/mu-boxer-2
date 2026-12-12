import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';

/**
 * The standalone fight host drives the Officer seat directly (#521): the roster
 * selector seats him, the shared chord fires through the real device paths, and
 * the standard HUD keeps the authoritative magazine. Devices: real keyboard and
 * touch pointer events, and the same controlled `navigator.getGamepads` the
 * other pad specs use — an emulation, not a physical controller.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const ammo = async (page: Page, seat: 'player' | 'worker'): Promise<string> => (await arena(page).getAttribute(`data-${seat}-ammo`)) ?? '';

/** Opens the fight page with the Officer seated under the human's keys. */
async function openOfficerSeat(page: Page, withPad = false): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  if (withPad) await installPad(page);
  await page.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await page.locator('#lineup-p1').selectOption('officer');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(page.locator('.player-hud strong')).toHaveText('УЧАСТКОВЫЙ');
  await expect(page.locator('#player-ammo')).toBeVisible();
  await expect(page.locator('#worker-ammo')).toBeHidden();
  await expect(page.locator('#player-ammo-value')).toHaveText('6');
  // The roster select must not keep the focus: its typing guard would swallow the keys.
  await page.locator('.arena-shell').focus();
  return errors;
}

/** Steps past the whole clip and returns whether the holster left the plain idle. */
async function holstered(page: Page): Promise<boolean> {
  await page.clock.runFor(500);
  return ['0', '1'].includes(await attr(page, 'player-pose')) && (await attr(page, 'player-action')) === '';
}

/** The CPU Officer seat: the clip cleared inside its 330 ms and no shot cel is drawn. */
async function holsteredWorker(page: Page): Promise<boolean> {
  await page.clock.runFor(500);
  return (await attr(page, 'worker-action')) === '' && Number(await attr(page, 'worker-pose')) < 8;
}

/** The exact Canvas raster of one moment. */
async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

test('the keyboard route: the campaign CPU fires both ways at a crossing Boxer', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard roster route with canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  // The Officer sits the CPU seat; the human Boxer parks in a facing guard. The
  // paced CPU walks in and fires: the left-facing release is his native one.
  await page.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await page.locator('#lineup-p2').selectOption('officer');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
  await page.locator('#start').click();
  await page.keyboard.down('KeyL');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await expect(page.locator('#worker-ammo')).toBeVisible();
  await expect(page.locator('#player-ammo')).toBeHidden();
  await page.locator('.arena-shell').focus();
  await page.keyboard.down('KeyL');
  // The call spends one beat before the paced shot: wait for the magazine to
  // change from its opening count instead of assuming a zeroed attribute.
  const openingAmmo = Number(await ammo(page, 'worker'));
  let leftAmmo = openingAmmo;
  for (let i = 0; i < 200 && leftAmmo === openingAmmo; i++) {
    await page.clock.runFor(60);
    leftAmmo = Number(await ammo(page, 'worker'));
  }
  await expect(arena(page)).toHaveAttribute('data-worker-ammo', /[1-5]/);
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  await canvasShot(page, info, 'officer-shot-left-release');
  expect(await holsteredWorker(page)).toBe(true);

  // The human Boxer dashes past the CPU Officer; the Officer turns and answers on
  // the mirrored side through the same paced policy.
  await page.keyboard.up('KeyL');
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 200 && Math.abs(Number(await number_(page, 'player-x')) - Number(await number_(page, 'worker-x'))) > 320; i++) {
    await page.clock.runFor(80);
  }
  await page.keyboard.down('KeyU');
  await page.clock.runFor(80);
  await page.keyboard.up('KeyU');
  await page.clock.runFor(700);
  await page.keyboard.up('KeyD');
  await expect.poll(async () => Number(await number_(page, 'player-x')) - Number(await number_(page, 'worker-x')), { timeout: 5000 }).toBeGreaterThan(0);
  await page.keyboard.down('KeyL');
  // The officer may already fire while the dash settles (#642's guard breaks slow
  // the paced rhythm): arm the baseline after the turn and wait for the next
  // release boundary, so the holster window samples the gap between attempts.
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '1');
  let rightAmmo = Number(await ammo(page, 'worker'));
  for (let i = 0; i < 200 && Number(await ammo(page, 'worker')) >= rightAmmo; i++) {
    await page.clock.runFor(60);
    rightAmmo = Number(await ammo(page, 'worker'));
  }
  await canvasShot(page, info, 'officer-shot-right-release');
  expect(await holsteredWorker(page)).toBe(true);

  // The magazine drains against the held guard keys — each covered shot breaks the
  // guard outright (#642) — and the CPU stops trying. Since the
  // dog call (#569) opens a hit window the guard cannot cover, a round may end
  // before the last cartridge; the drain-to-empty and no-overdraw contract is
  // covered by `versus-officer-ammo.spec.ts`, and the restart refills the seat.
  for (let i = 0; i < 600 && Number(await ammo(page, 'worker')) > 0 && (await attr(page, 'phase')) === 'fighting'; i++) {
    await page.clock.runFor(80);
  }
  if ((await attr(page, 'phase')) === 'fighting') {
    await expect(arena(page)).toHaveAttribute('data-worker-ammo', '0');
    await expect(page.locator('#worker-ammo-value')).toHaveText('0');
    const emptyRow = await page.evaluate(() => document.querySelector('#worker-ammo')?.parentElement?.classList.contains('empty-ammo'));
    expect(emptyRow, 'the empty magazine reads in the empty state').toBe(true);
    const hpAfter = Number((await page.locator('#player-hp').textContent())?.split('/')[0]?.trim());
    await page.clock.runFor(2000);
    await expect(arena(page)).toHaveAttribute('data-worker-ammo', '0');
    expect(Number((await page.locator('#player-hp').textContent())?.split('/')[0]?.trim())).toBe(hpAfter);
    await page.locator('#pause').click();
    await page.locator('#pause-restart').click();
  } else {
    // Finish the fall/K.O./fade on the fake clock, then retry from the result card.
    await page.clock.runFor(3500);
    await expect(page.locator('#restart')).toBeVisible();
    await page.locator('#restart').click();
  }
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#worker-ammo-value')).toHaveText('6');
  expect(errors).toEqual([]);
});

// The arena attribute reader the helpers above share.
async function number_(page: Page, key: string): Promise<number> {
  return Number(await arena(page).getAttribute(`data-${key}`));
}

test('the touch panel owns the dedicated shot button and fires through it', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'touch pointer route');
  test.setTimeout(120_000);
  await openOfficerSeat(page);
  // The officer panel: walking directions and the shot, no refused controls.
  // The stand files the recipe macros behind «ЕЩЁ ПРИЁМЫ»; open it like a player.
  await page.locator('.extra-moves summary').click();
  await expect(page.locator('button[data-input="shot"]')).toBeVisible();
  // The shared Heavy button is part of the Officer panel now; the desktop layout
  // keeps the coarse-pointer panel display-none, so the panel sync owns the attribute.
  expect(await page.locator('button[data-input="heavy"]').evaluate(button => (button as HTMLButtonElement).hidden), 'the panel keeps the plain Heavy').toBe(false);
  for (const input of ['up', 'block', 'light', 'leadKick', 'rearKick', 'dodge', 'down']) {
    await expect(page.locator(`button[data-input="${input}"]`)).toBeHidden();
  }
  await page.locator('button[data-input="shot"]').click();
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'shot');
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-player-ammo', '5');
  expect(await holstered(page)).toBe(true);
});

test('the pad reaches the shot through the same chord grammar', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'controlled gamepad route');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openOfficerSeat(page, true);
  // The first synthetic press wakes the pad poller; the raw light press it
  // carries is refused for the Officer like any unarmed button.
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  // D-pad back (14 at facing right), release, then d-pad forward (15) + South (light).
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(14, true));
  await page.clock.runFor(60);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(14, false));
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(15, true));
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(60);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(15, false));
  await expect(arena(page)).toHaveAttribute('data-player-action', 'shot');
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-player-ammo', '5');
  expect(await holstered(page)).toBe(true);
  expect(errors).toEqual([]);
});

test('the pause guide scopes the shot entry with its command per device', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'guide scoping');
  test.setTimeout(120_000);
  await openOfficerSeat(page);
  await page.locator('#pause').click();
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  // The new group tab and the entry with the chord, per the active device.
  const group = page.locator('#guide-groups .guide-tab', { hasText: 'Выстрел' });
  await expect(group).toBeVisible();
  await group.click();
  const item = page.locator('#guide-list .guide-item').first();
  await expect(item).toContainText('Выстрел участкового');
  await expect(item.locator('.guide-item-command')).toContainText('←');
  await page.locator('#guide-back').click();
  void info;
});
