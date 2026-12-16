import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { harness } from '../browser-harness.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { downMuzzle, flashCorePixels, straightMuzzle } from './muzzle-flash.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's muzzle flash (#643): one warm star with a bright core at the
 * registered muzzle, for every completed release and never for an interrupted
 * windup. The flash travels the shared one-shot cue path (#640), so Story,
 * Versus, practice and the animation viewer all present it; these scenarios
 * prove it on the real Canvas of each host in both facings and both aims.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));

/** A phone-sized arena scale is not the subject: the flash is a full-raster Canvas mark. */
const NO_FLASH_MAX = 10;

const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, difficulty: 'warmup',
  dev: { showHitboxes: false, combatCameraEnabled: false },
});

async function openPractice(page: Page, p1: string, p2: string, training = false): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
  await page.goto(`${origin}/fight.html?renderScale=1`);
  await page.locator('#lineup-p1').selectOption(p1);
  await page.locator('#lineup-p2').selectOption(p2);
  if (training) await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'off');
  await page.locator('.arena-shell').focus();
}

async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

/** Clicks the Officer's direct touch button and jumps whole fixed-step batches past the release. */
async function fireByButton(page: Page, input: 'shot' | 'shotDown'): Promise<void> {
  const before = Number(await attr(page, 'player-ammo'));
  // The first jump crosses the 190 ms release boundary inside one host frame: the
  // completed release must still be drawn after the batch (the renderer keeps a
  // fresh flash for its first draw). A tap that started nothing after four
  // batches is retried once, as a player would tap again on a busy frame.
  for (let tap = 0; tap < 2; tap++) {
    await page.locator(`button[data-input="${input}"]`).click();
    for (let i = 0; i < 4; i++) {
      await page.clock.fastForward(100);
      if (Number(await attr(page, 'player-ammo')) < before) return;
    }
    if ((await attr(page, 'player-action')) !== '') {
      for (let i = 0; i < 4; i++) {
        await page.clock.fastForward(100);
        if (Number(await attr(page, 'player-ammo')) < before) return;
      }
      throw new Error('the started shot never released');
    }
  }
  throw new Error('the shot release never came');
}

async function recover(page: Page): Promise<void> {
  // Past the shared shot cooldown and the 330 ms clip; the ride-out follows the
  // catalog wait so a retune cannot desync the drill (#645).
  await page.clock.runFor(combatData.cooldowns.shot * 1000 + 200);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
}

test('practice: every completed release flashes, an interrupted windup does not', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard/touch practice route with Canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openPractice(page, 'officer', 'boxer');
  await page.locator('.extra-moves summary').click();

  // A hit: the passive Boxer stands in the band.
  const officerX = await num(page, 'player-x');
  const facing = await num(page, 'player-facing');
  expect(facing).toBe(1);
  const hpBefore = Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim());
  await fireByButton(page, 'shot');
  const hitCore = await flashCorePixels(page, straightMuzzle(officerX, facing));
  expect(hitCore, 'the completed straight release shows the bright core').toBeGreaterThan(250);
  await canvasShot(page, info, 'practice-straight-hit-release-canvas');
  // The flight resolves on its own arrival step, after the release flash.
  for (let i = 0; i < 80 && Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim()) >= hpBefore; i++) {
    await page.clock.fastForward(20);
  }
  expect(Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim())).toBeLessThan(hpBefore);
  await recover(page);

  // A miss: the Officer backs out of his own 600 px band and still flashes.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 30 && (await num(page, 'worker-x')) - (await num(page, 'player-x')) < combatData.shot.muzzle.ahead + combatData.shot.range + 40; i++) {
    await page.clock.runFor(80);
  }
  await page.keyboard.up('KeyA');
  // The released key settles in its own frame before the touch tap, so the tap is
  // never read together with the direction change.
  await page.clock.runFor(30);
  expect(await num(page, 'worker-x') - await num(page, 'player-x'), 'the target stands outside the shot band')
    .toBeGreaterThan(combatData.shot.muzzle.ahead + combatData.shot.range);
  const missHp = Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim());
  await fireByButton(page, 'shot');
  const missX = await num(page, 'player-x');
  const missCore = await flashCorePixels(page, straightMuzzle(missX, facing));
  expect(missCore, 'a miss releases the same visible flash').toBeGreaterThan(250);
  await canvasShot(page, info, 'practice-straight-miss-release-canvas');
  expect(Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim())).toBe(missHp);
  await recover(page);

  // The descending aim uses its own registered muzzle and angles the star down.
  await fireByButton(page, 'shotDown');
  const downX = await num(page, 'player-x');
  const downCore = await flashCorePixels(page, downMuzzle(downX, facing));
  expect(downCore, 'the descending release flashes at the down muzzle').toBeGreaterThan(250);
  await canvasShot(page, info, 'practice-down-release-canvas');
  await recover(page);

  // A pause keeps the last drawn frame, and resume plays the same flash out once:
  // no second release, no replayed cue.
  await fireByButton(page, 'shot');
  const pausedCore = await flashCorePixels(page, straightMuzzle(await num(page, 'player-x'), facing));
  expect(pausedCore).toBeGreaterThan(250);
  await page.locator('#pause').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  expect(await flashCorePixels(page, straightMuzzle(await num(page, 'player-x'), facing)), 'the paused frame keeps the flash').toBeGreaterThan(250);
  await page.locator('#resume').click();
  await page.clock.runFor(120);
  expect(await flashCorePixels(page, straightMuzzle(await num(page, 'player-x'), facing)), 'resume neither repeats nor keeps the flash').toBeLessThan(NO_FLASH_MAX);
  expect(await attr(page, 'player-ammo')).toBe('2');
  await recover(page);

  // A round reset inside the flash window clears the effect world with it.
  await fireByButton(page, 'shot');
  expect(await flashCorePixels(page, straightMuzzle(await num(page, 'player-x'), facing))).toBeGreaterThan(250);
  await page.locator('#pause').click();
  await page.locator('#pause-restart').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  // The reset clears the effect world at once; the next frame draws the fresh
  // countdown, where an uncleared 50 ms flash would still be inside its life.
  await page.clock.runFor(16);
  expect(await flashCorePixels(page, straightMuzzle(await num(page, 'player-x'), facing)), 'a restart starts without the spent round flash').toBeLessThan(NO_FLASH_MAX);
  expect(await attr(page, 'player-ammo'), 'the fresh round refills the magazine').toBe(String(combatData.shot.magazine));
  expect(errors).toEqual([]);
});

test('practice: the CPU Officer flashes in both aims with the mirrored left facing', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard practice route with Canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openPractice(page, 'boxer', 'officer');
  expect(await num(page, 'worker-facing')).toBe(-1);

  // A guarded contact: the Boxer holds his facing guard, the CPU fires the straight
  // aim into it and the same warm flash appears at the left-facing muzzle.
  await page.keyboard.down('KeyL');
  const opening = Number(await attr(page, 'worker-ammo'));
  for (let i = 0; i < 800 && Number(await attr(page, 'worker-ammo')) === opening; i++) await page.clock.runFor(20);
  const straightCore = await flashCorePixels(page, straightMuzzle(await num(page, 'worker-x'), -1));
  expect(straightCore, 'the left-facing straight flash sits downrange of the registered muzzle').toBeGreaterThan(250);
  await canvasShot(page, info, 'practice-left-straight-guard-release-canvas');
  await expect(page.locator('#player-hp'), 'a covered shot deals no HP damage').toHaveText('200 / 200');
  await page.keyboard.up('KeyL');

  // A crouch draws the descending aim: its flash angles down along the same mirrored line.
  await page.keyboard.down('KeyS');
  let released = false;
  for (let i = 0; i < 1200 && !released; i++) {
    await page.clock.runFor(20);
    released = (await attr(page, 'worker-action')) === 'shotDown' && Number(await attr(page, 'worker-ammo')) < opening - 1;
  }
  expect(released, 'the paced CPU answers the crouch with the descending aim').toBe(true);
  const downCore = await flashCorePixels(page, downMuzzle(await num(page, 'worker-x'), -1));
  expect(downCore, 'the left-facing descending flash angles down with its aim').toBeGreaterThan(250);
  await canvasShot(page, info, 'practice-left-down-release-canvas');
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('an interrupted windup releases no flash and spends no cartridge', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'training dummy switch route');
  test.setTimeout(180_000);
  await openPractice(page, 'boxer', 'officer', true);
  await expect(arena(page)).toHaveAttribute('data-training', 'true');
  await page.locator('#training-dummy').selectOption('cpu');
  const opening = Number(await attr(page, 'worker-ammo'));
  // The CPU arms the shot; the dummy switch to idle clears that execution before
  // the release boundary, so the shared cue path never receives a release event.
  for (let i = 0; i < 600 && (await attr(page, 'worker-action')) !== 'shot' && (await attr(page, 'worker-action')) !== 'shotDown'; i++) {
    await page.clock.runFor(20);
  }
  expect(['shot', 'shotDown'], 'the CPU armed a shot first').toContain(await attr(page, 'worker-action'));
  await page.locator('#training-dummy').selectOption('idle');
  await expect(arena(page)).toHaveAttribute('data-worker-action', '');
  for (let i = 0; i < 15; i++) {
    await page.clock.runFor(20);
    expect(await flashCorePixels(page, straightMuzzle(await num(page, 'worker-x'), -1)), `no flash at slice ${i}`).toBeLessThan(NO_FLASH_MAX);
    expect(await flashCorePixels(page, downMuzzle(await num(page, 'worker-x'), -1)), `no descending flash at slice ${i}`).toBeLessThan(NO_FLASH_MAX);
  }
  expect(await attr(page, 'worker-ammo')).toBe(String(opening));
});

test('versus: the common presentation shows the flash of a released shot', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard versus route with Canvas evidence');
  test.setTimeout(180_000);
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru&renderScale=1`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();

  // The P1 chord: Versus feeds the same combat events to sound and to the shared
  // presentation, so the release reaches the muzzle cue list, not only the audio.
  const opening = Number(await attr(page, 'player-ammo'));
  await page.keyboard.down('KeyA'); await page.clock.runFor(60); await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyD'); await page.keyboard.down('KeyJ'); await page.clock.runFor(80);
  await page.keyboard.up('KeyD'); await page.keyboard.up('KeyJ');
  for (let i = 0; i < 80 && Number(await attr(page, 'player-ammo')) === opening; i++) await page.clock.runFor(10);
  expect(Number(await attr(page, 'player-ammo')), 'one cartridge left the P1 magazine').toBe(opening - 1);
  const core = await flashCorePixels(page, straightMuzzle(await num(page, 'player-x'), 1));
  expect(core, 'the Versus Canvas shows the same warm-core flash').toBeGreaterThan(250);
  await canvasShot(page, info, 'versus-straight-release-canvas');
  // The hit feedback of the shared presentation arrives on the same event list.
  await expect(page.locator('#worker-hp')).not.toHaveText('240 / 240');
});

test('animation viewer: both aims flash, reduced motion keeps a smaller flash, a segment reset clears it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer Canvas evidence');
  test.setTimeout(240_000);
  const openViewer = async (scene: string, reducedMotion = false) => {
    const viewerPage = await page.context().newPage();
    await viewerPage.emulateMedia({ reducedMotion: reducedMotion ? 'reduce' : 'no-preference' });
    await viewerPage.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
    await viewerPage.goto(`${origin}/animations.html?char=officer&id=${scene}&out=hit&zoom=1&side=1&t=0.18`);
    const viewer = viewerPage.locator('#viewer-canvas');
    await expect(viewer).toHaveAttribute('data-loaded', 'true');
    await viewerPage.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
    await expect(viewer).toHaveAttribute('data-step', '22');
    await viewerPage.locator('#viewer-play').click();
    return viewerPage;
  };
  const forwardToFlash = async (viewerPage: Page, point: { x: number; y: number }): Promise<number> => {
    for (let i = 0; i < 8; i++) {
      await viewerPage.clock.fastForward(16);
      const count = await flashCorePixels(viewerPage, point, 80, '#viewer-canvas');
      // A few near-white arena pixels sit under the square: wait for the core mass.
      if (count > 50) return count;
    }
    return 0;
  };
  const png = async (viewerPage: Page, name: string): Promise<void> => {
    const data = await viewerPage.locator('#viewer-canvas').evaluate((el: HTMLCanvasElement) => el.toDataURL('image/png'));
    writeFileSync(info.outputPath(`${name}.png`), Buffer.from(data.split(',')[1]!, 'base64'));
  };

  // The viewed Officer sits at PREVIEW_ACTOR_X facing right in both scenes.
  const straightPage = await openViewer('shot');
  const straight = await forwardToFlash(straightPage, straightMuzzle(600, 1));
  expect(straight, 'the viewer shows the straight flash').toBeGreaterThan(250);
  await png(straightPage, 'viewer-straight-release-canvas');
  await straightPage.locator('#viewer-restart').click();
  expect(await flashCorePixels(straightPage, straightMuzzle(600, 1), 80, '#viewer-canvas'), 'a segment reset clears the effect').toBeLessThan(NO_FLASH_MAX);
  await straightPage.close();

  const downPage = await openViewer('shotDown');
  const down = await forwardToFlash(downPage, downMuzzle(600, 1));
  expect(down, 'the viewer shows the descending flash').toBeGreaterThan(250);
  await png(downPage, 'viewer-down-release-canvas');
  await downPage.close();

  // Reduced motion: the same release and the same host keep a smaller visible flash.
  const calmPage = await openViewer('shot', true);
  const calm = await forwardToFlash(calmPage, straightMuzzle(600, 1));
  expect(calm, 'reduced motion still shows a readable flash').toBeGreaterThan(80);
  expect(calm, 'the reduced-motion flash is smaller than the full one').toBeLessThan(straight * .8);
  await png(calmPage, 'viewer-reduced-motion-release-canvas');
  await calmPage.close();
});
