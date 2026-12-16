import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { harness } from '../browser-harness.ts';

/**
 * The downward aim rides the same fight host as the straight shot (#522): the CPU
 * Officer answers a steady crouch with the descending shot in both facings, the
 * human chords and the touch button reach it, one HUD count funds both aims, and
 * a target the descending path no longer intersects keeps the normal miss.
 */
const origin = harness.previewBase;
const arenaLocator = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arenaLocator(page).getAttribute(`data-${key}`)) ?? '';
const number_ = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const ammo = async (page: Page, seat: 'player' | 'worker'): Promise<string> => (await arenaLocator(page).getAttribute(`data-${seat}-ammo`)) ?? '';
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

/** The exact Canvas raster of one moment. */
async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

/** Opens the fight with the CPU Officer on the far seat and the human Boxer near it. */
async function openCpuOfficer(page: Page, training = false): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await page.locator('#lineup-p2').selectOption('officer');
  if (training) await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arenaLocator(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arenaLocator(page)).toHaveAttribute('data-opponent-character', 'officer');
  await page.locator('.arena-shell').focus();
  return errors;
}

/** Opens the fight with the human Officer on the near seat and the Boxer on the far one. */
async function openHumanOfficer(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arenaLocator(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arenaLocator(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arenaLocator(page)).toHaveAttribute('data-opponent-character', 'boxer');
  await expect(page.locator('#player-ammo')).toBeVisible();
  await expect(page.locator('#player-ammo-value')).toHaveText('6');
  await page.locator('.arena-shell').focus();
  return errors;
}

/** Steps the paused clock until the predicate holds; returns when it first does. */
async function pollUntil(page: Page, read: () => Promise<boolean>, slices = 400): Promise<void> {
  for (let i = 0; i < slices; i++) {
    if (await read()) return;
    await page.clock.runFor(25);
  }
  throw new Error('the expected state never came');
}

/** Steps until the CPU Officer's downward release lands; captures the flash raster right after it. */
async function captureDownRelease(page: Page, info: TestInfo, name: string): Promise<void> {
  await pollUntil(page, async () => await attr(page, 'worker-action') === 'shotDown');
  const opening = await ammo(page, 'worker');
  await pollUntil(page, async () => await ammo(page, 'worker') !== opening);
  await canvasShot(page, info, name);
}

test('the CPU Officer answers a steady crouch with the downward shot in both facings', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard roster route with canvas evidence');
  test.setTimeout(180_000);
  const errors = await openCpuOfficer(page);

  // The human Boxer holds a steady crouch inside the Officer's band: the high line
  // never pays, so the paced CPU chooses the descending aim and the crouch takes it.
  await page.keyboard.down('KeyS');
  await captureDownRelease(page, info, 'officer-shot-down-left-release');
  await expect(arenaLocator(page)).toHaveAttribute('data-worker-facing', '-1');
  // The visible flight resolves on its own arrival step: wait for the crouch to take it.
  await pollUntil(page, async () => await hp(page, 'player') === 150);
  await expect(page.locator('#player-hp')).toHaveText('150 / 200');
  expect(await holsteredWorker(page)).toBe(true);

  // The Boxer closes standing (the Officer would retreat from a close crouch-walk),
  // ducks under any straight aim the Officer starts during the approach — the
  // #827 flight still leaves the whole telegraph-to-arrival window to that duck —
  // and dashes past while the shared wait after each release keeps the air clear.
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 40 && await number_(page, 'player-x') - await number_(page, 'worker-x') <= 0; i++) {
    const aiming = await attr(page, 'worker-action') === 'shot' || Number(await attr(page, 'shots')) > 0;
    if (aiming) {
      // A started straight windup or a live flight: hold the crouch under the line.
      await page.keyboard.down('KeyS');
      await page.clock.runFor(40);
      continue;
    }
    await page.keyboard.up('KeyS');
    if (Math.abs(await number_(page, 'player-x') - await number_(page, 'worker-x')) <= 340) {
      await page.keyboard.down('KeyU');
      await page.clock.runFor(80);
      await page.keyboard.up('KeyU');
    }
    await page.clock.runFor(120);
  }
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyS');
  await expect.poll(async () => await number_(page, 'player-x') - await number_(page, 'worker-x'), { timeout: 5000 }).toBeGreaterThan(0);
  await page.keyboard.down('KeyS');
  await captureDownRelease(page, info, 'officer-shot-down-right-release');
  await expect(arenaLocator(page)).toHaveAttribute('data-worker-facing', '1');
  // The second descending flight lands on the crouch; the exact shares are the model
  // suite's business — here the facing and the aim choice carry the demonstration.
  await pollUntil(page, async () => await hp(page, 'player') < 150);
  expect(await holsteredWorker(page)).toBe(true);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

/** The CPU Officer seat holsters the descending clip inside its 330 ms. */
async function holsteredWorker(page: Page): Promise<boolean> {
  await page.clock.runFor(500);
  return (await attr(page, 'worker-action')) === '' && Number(await attr(page, 'worker-pose')) < 8;
}

/** Opens the training fight with the human Officer and a standing Boxer dummy. */
async function openTraining(page: Page, dummy: 'idle' | 'guard'): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arenaLocator(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arenaLocator(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arenaLocator(page)).toHaveAttribute('data-opponent-character', 'boxer');
  await page.locator('#training-dummy').selectOption(dummy);
  await page.locator('.arena-shell').focus();
  return errors;
}

/** The forward → back + light chord of the downward aim (#522). */
async function downChord(page: Page): Promise<void> {
  await page.keyboard.down('KeyD');
  await page.clock.runFor(60);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyA');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(40);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-action', 'shotDown');
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyJ');
}

/** The back → forward + light chord of the straight aim (#521). */
async function straightChord(page: Page): Promise<void> {
  await page.keyboard.down('KeyA');
  await page.clock.runFor(60);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(40);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-action', 'shot');
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyJ');
}

/** Walks the Officer until the pair's root gap satisfies `want`. */
async function walkToGap(page: Page, want: (gap: number) => boolean, key: string): Promise<void> {
  await page.keyboard.down(key);
  await pollUntil(page, async () => want(Math.abs(await number_(page, 'player-x') - await number_(page, 'worker-x'))));
  await page.keyboard.up(key);
}

test('the forward-back chord fires the downward aim; both aims draw one HUD magazine', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await openTraining(page, 'idle');
  // The descending aim from the authored spawn distance: the descending query does
  // not reach, and the ordinary miss spends the shared cartridge alone.
  await downChord(page);
  await page.clock.runFor(220);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-ammo', '5');
  await expect(page.locator('#worker-hp')).toHaveText('200 / 200');
  await page.clock.runFor(500);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-action', '');

  // Inside the descending reach the same chord lands exactly 25% of max health.
  // The walk fits inside the shared wait; the chord itself lands after the tuned
  // 2.2 s wait (#645) has expired — moving during the wait is the accepted flow.
  await walkToGap(page, gap => gap <= 520, 'KeyD');
  await page.clock.runFor(2300);
  await downChord(page);
  await page.clock.runFor(220);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-ammo', '4');
  await pollUntil(page, async () => (await page.locator('#worker-hp').textContent())?.startsWith('150 /') === true);
  await expect(page.locator('#worker-hp')).toHaveText('150 / 200');
  await page.clock.runFor(500);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-action', '');

  // The shared cooldown between releases runs out before the straight chord: the
  // aims pay one wait, whatever the aim switch — the ride-out covers the tuned 2.2 s.
  await page.clock.runFor(2300);
  // The straight chord keeps its own aim from the same magazine: 50% on the target.
  await straightChord(page);
  await page.clock.runFor(220);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-ammo', '3');
  await pollUntil(page, async () => (await page.locator('#worker-hp').textContent())?.startsWith('100 /') === true);
  await expect(page.locator('#worker-hp')).toHaveText('100 / 200');
  await page.clock.runFor(500);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-action', '');
  expect(errors).toEqual([]);
});

test('the touch panel owns the direct down-shot button', async ({ page }) => {
  test.setTimeout(120_000);
  await openHumanOfficer(page);
  await page.locator('.extra-moves summary').click();
  await expect(page.locator('button[data-input="shotDown"]')).toBeVisible();
  await page.locator('button[data-input="shotDown"]').click();
  await page.clock.runFor(120);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-action', 'shotDown');
  await page.clock.runFor(200);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-ammo', '5');
  await page.clock.runFor(500);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-action', '');
});

test('the dummy drops its low crouch with the aim clip, so the descending flight drops over the standing guard', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await openTraining(page, 'guard');
  // The guard dummy's crouch follows the shooter's low-level clip; the 330 ms
  // holster releases it before the descending projectile arrives. The arrival
  // pose is then a standing facing guard, which the low line drops over: the
  // full share lands instead of a low-guard break (#732).
  await walkToGap(page, gap => gap <= 520, 'KeyD');
  await downChord(page);
  await page.clock.runFor(220);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-ammo', '5');
  await pollUntil(page, async () => (await page.locator('#worker-hp').textContent())?.startsWith('150 /') === true);
  await expect(page.locator('#worker-hp')).toHaveText('150 / 200');
  await expect(arenaLocator(page)).toHaveAttribute('data-worker-guard', '100');
  await page.clock.runFor(500);
  await expect(arenaLocator(page)).toHaveAttribute('data-player-action', '');
  expect(errors).toEqual([]);
});
