import { writeFileSync } from 'node:fs';
import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { flashCorePixels, straightMuzzle } from './muzzle-flash.ts';

const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const number = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));
const walkCel = async (page: Page) => (await arena(page).getAttribute('data-worker-walk-cel')) ?? '';
const gap = async (page: Page) => Math.abs(await number(page, 'player-x') - await number(page, 'worker-x'));
const phase = (page: Page) => arena(page).getAttribute('data-phase');

async function openGame(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'warmup', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  // The 1:1 backing store makes the Canvas frames comparable with the approved preview raster.
  await page.goto(`${origin}/game.html?renderScale=1`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

/** The real story route through the intro, the Worker chapter and the precinct cutscene. */
async function reachWorkerFight(page: Page): Promise<void> {
  await openGame(page);
  await page.locator('#new-game').click();
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** Holds the Boxer into the retreating Officer and throws jabs until the round result appears. */
async function winFightWithKeys(page: Page): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (await phase(page) !== 'fighting') break;
    const px = await number(page, 'player-x'), wx = await number(page, 'worker-x');
    const key = wx >= px ? 'KeyD' : 'KeyA';
    await page.keyboard.up(key === 'KeyD' ? 'KeyA' : 'KeyD');
    await page.keyboard.down(key);
    await page.clock.runFor(120);
    await page.keyboard.press('KeyJ');
    await page.clock.runFor(220);
  }
  await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
  await page.clock.runFor(3000);
}

async function reachOfficerFight(page: Page): Promise<void> {
  await reachWorkerFight(page);
  await winFightWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await page.locator('#fight-continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  // The guard rises before the first live second: the CPU's opening band shot
  // must meet a held facing guard, not an unguarded Boxer (#521).
  await page.keyboard.down('KeyL');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** Shell viewport, full page, the exact Canvas raster and the diagnostics of one captured moment. */
async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${name}.png`) });
  await page.screenshot({ path: info.outputPath(`${name}-full.png`) });
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
  writeFileSync(info.outputPath(`${name}.json`), JSON.stringify({
    playerX: await number(page, 'player-x'), workerX: await number(page, 'worker-x'),
    workerFacing: await number(page, 'worker-facing'), idleCel: await arena(page).getAttribute('data-worker-idle-cel'),
    walkCel: await walkCel(page), pose: await arena(page).getAttribute('data-worker-pose'),
    cameraScale: await arena(page).getAttribute('data-camera-scale'),
    ammo: await arena(page).getAttribute('data-worker-ammo'),
    time: await number(page, 'time'), phase: await phase(page),
  }, null, 1));
}

/**
 * The campaign CPU opens the encounter inside his shot band, so the Boxer parks in
 * a held facing guard and burns the magazine through covered shots (#521, #642):
 * every release spends one cartridge, the sightings and the muzzle flash play on
 * the approved clip, the holster returns him to his walk, and every covered shot
 * breaks the guard outright for zero HP — the parked Boxer finishes the magazine
 * untouched, so the choreography afterwards runs on a walk-only CPU.
 */
async function burnCpuMagazine(page: Page, info: TestInfo | null): Promise<number> {
  const startAmmo = Number((await arena(page).getAttribute('data-worker-ammo')) ?? 6);
  await page.keyboard.down('KeyL');
  let released = 0;
  let captured = false;
  let ammo = startAmmo;
  for (let i = 0; i < 800 && ammo > 0; i++) {
    // Short slices catch the 50 ms flash on the release frame itself.
    await page.clock.runFor(16);
    const next = Number((await arena(page).getAttribute('data-worker-ammo')) ?? 6);
    if (next < ammo) {
      released++;
      if (!captured && info) {
        // The story host draws through the shared renderer: the same warm core is
        // visible at the registered left-facing muzzle on the release frame.
        const core = await flashCorePixels(page, straightMuzzle(await number(page, 'worker-x'), -1));
        expect(core, 'the Story host shows the completed release flash').toBeGreaterThan(250);
        await capture(page, info, 'officer-shot-story-release');
        captured = true;
      }
      ammo = next;
    }
  }
  await page.keyboard.up('KeyL');
  expect(released, 'the paced CPU empties the rest of its magazine into the guard').toBe(startAmmo);
  expect(ammo).toBe(0);
  await expect(arena(page)).toHaveAttribute('data-worker-ammo', '0');
  return Number((await page.locator('#player-hp').textContent())?.split('/')[0]?.trim());
}

test('the campaign Officer walks in, backs off with the guard facing the Boxer, idles and takes a punch', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard story route with canvas evidence');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await reachOfficerFight(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await expect(page.locator('.worker-hud strong')).toHaveText('УЧАСТКОВЫЙ');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await expect(page.locator('#arena')).toHaveAttribute('aria-label', 'Бой: Боксёр против Участкового.');
  // The officer seat shows the authoritative magazine (#521); the Boxer seat shows none.
  await expect(page.locator('#worker-ammo')).toBeVisible();
  await expect(page.locator('#player-ammo')).toBeHidden();
  await expect(page.locator('#worker-ammo-value')).toHaveText(/[0-6]/);

  // The Boxer parks in a facing guard and burns the CPU magazine through blocked
  // chips; the sighting, the release and the fast holster play on the approved clip.
  const hpAfterMagazine = await burnCpuMagazine(page, info);
  // Covered shots break the guard outright for zero HP (#642): the parked Boxer
  // finishes the whole magazine untouched and the fight stays winnable through
  // the spent ammunition.
  expect(hpAfterMagazine).toBe(200);
  // The holster is fast: the officer is back on his idle cel right after the last one.
  await page.clock.runFor(400);
  expect(await walkCel(page)).toBe('');
  await capture(page, info, 'officer-shot-story-holstered');

  // The walk choreography needs his approach with room behind the Boxer: press
  // him across the arena into his own wall first (he backs off along his cels).
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 240 && (await number(page, 'worker-x')) < 1300; i++) await page.clock.runFor(80);
  await page.keyboard.up('KeyD');

  // Approach: the Boxer backs away past the hold band and the spent CPU follows on
  // the approved forward cycle — observed while the retreat keeps opening the gap.
  let approachStart: number | null = null;
  const approachCels: string[] = [];
  let approachCaptured = false;
  let walkedAtAll = '';
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 400; i++) {
    await page.clock.runFor(60);
    const cel = await walkCel(page);
    if (cel !== '') {
      walkedAtAll = cel;
      // The cycle restarts from its first position after the hold-to-approach
      // transition — and again after a mid-approach shepherd call plants him
      // (#644): a fresh run re-anchors the walked distance either way.
      if (cel === '0' || (approachCels.length > 0 && approachCels[approachCels.length - 1] !== cel)) {
        if (cel === '0') {
          approachCels.length = 0;
          approachStart = null;
        }
        if (approachCels[approachCels.length - 1] !== cel) approachCels.push(cel);
        if (approachStart === null) approachStart = await number(page, 'worker-x');
        if (!approachCaptured && approachStart !== null && approachStart - (await number(page, 'worker-x')) > 120) {
          await capture(page, info, 'officer-walk-approach');
          approachCaptured = true;
        }
        if (approachStart !== null && approachStart - (await number(page, 'worker-x')) > 200) break;
      }
    }
    if (await gap(page) > 780) break;
  }
  await page.keyboard.up('KeyA');
  expect(walkedAtAll, 'the officer follows the reopened distance on his walk cels').not.toBe('');
  expect(approachCaptured, 'the approach frame is captured while the walk C cels play').toBe(true);
  expect(approachCels.length).toBeGreaterThan(1);
  expect(approachCels.every((cel, index) => index === 0 || Number(cel) === (Number(approachCels[index - 1]) + 1) % 6), approachCels.join(',')).toBe(true);
  expect(await number(page, 'worker-facing')).toBe(-1);
  // The officer closes the reopened distance and settles in his hold band.
  for (let i = 0; i < 200 && (await walkCel(page)) !== ''; i++) await page.clock.runFor(100);

  // Hold: the middle band stops him on the approved idle cel.
  await expect.poll(() => walkCel(page), { timeout: 5000 }).toBe('');
  await page.clock.runFor(200);
  const holdX = await number(page, 'worker-x');
  await page.clock.runFor(400);
  expect(await number(page, 'worker-x')).toBe(holdX);
  await expect(arena(page)).toHaveAttribute('data-worker-idle-cel', /[01]/);
  await capture(page, info, 'officer-walk-idle');

  // Retreat: pressing in makes him back off while still facing the Boxer.
  await page.keyboard.down('KeyD');
  await page.clock.runFor(900);
  await expect.poll(() => walkCel(page), { timeout: 5000 }).not.toBe('');
  const retreatStart = await number(page, 'worker-x');
  const retreatCels: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.clock.runFor(40);
    const cel = await walkCel(page);
    if (cel !== '' && retreatCels[retreatCels.length - 1] !== cel) retreatCels.push(cel);
    if ((await number(page, 'worker-x')) - retreatStart > 140) break;
  }
  await page.keyboard.up('KeyD');
  expect(retreatCels.length, retreatCels.join(',')).toBeGreaterThan(1);
  expect(retreatCels.every((cel, index) => index === 0 || Number(cel) === (Number(retreatCels[index - 1]) + 5) % 6), retreatCels.join(',')).toBe(true);
  expect(await number(page, 'worker-x')).toBeGreaterThan(retreatStart);
  expect(await number(page, 'worker-facing')).toBe(-1);
  await capture(page, info, 'officer-walk-retreat');

  // Reversal: the Boxer steps back, the Officer stops, then walks the same cels forward again.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 20 && (await gap(page)) < 400; i++) await page.clock.runFor(100);
  await page.clock.runFor(150);
  await expect.poll(() => walkCel(page), { timeout: 5000 }).toBe('');
  await capture(page, info, 'officer-walk-reversal-idle');
  let forward: string = '';
  for (let i = 0; i < 30 && forward === ''; i++) {
    await page.clock.runFor(60);
    forward = await walkCel(page);
  }
  expect(forward, 'the Officer walks toward the retreated Boxer again').not.toBe('');
  expect(await number(page, 'worker-facing')).toBe(-1);
  await capture(page, info, 'officer-walk-reversal-forward');
  await page.keyboard.up('KeyA');

  // Both drawn sides: the side-change dash carries the Boxer past the Officer, who keeps
  // facing him and backs off with the mirrored approved cels. The officer is lured off
  // any wall first: he follows the backing-out Boxer into the open, where the dash has
  // its landing room.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 200 && (await gap(page)) < 560; i++) await page.clock.runFor(100);
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 80 && (await gap(page)) > 320; i++) await page.clock.runFor(60);
  expect(await gap(page)).toBeLessThanOrEqual(330);
  await page.keyboard.press('KeyU');
  await page.clock.runFor(700);
  await page.keyboard.up('KeyD');
  await expect.poll(async () => (await number(page, 'player-x')) - (await number(page, 'worker-x')), { timeout: 5000 }).toBeGreaterThan(0);
  expect(await number(page, 'worker-facing')).toBe(1);
  const mirrorKey = (await number(page, 'worker-x')) > (await number(page, 'player-x')) ? 'KeyD' : 'KeyA';
  // The repeatable call (#644) may grip the Boxer mid-walk, and the arena wall
  // can pin the away walk inside the Officer's hold band, where he correctly
  // holds his ground. The drive keeps the key held past a bite, and when the
  // gap stops answering because the wall pinned the pair, it closes instead:
  // under his retreat edge the same mirrored back-off cels play.
  let sawWalk = '';
  let holding = mirrorKey;
  let prevGap = -1, stuck = 0;
  await page.keyboard.down(mirrorKey);
  for (let i = 0; i < 200 && !sawWalk; i++) {
    await page.clock.runFor(100);
    sawWalk = await walkCel(page);
    if (sawWalk) break;
    const g = await gap(page);
    stuck = Math.abs(g - prevGap) < 1 ? stuck + 1 : 0;
    prevGap = g;
    if (stuck > 8) {
      await page.keyboard.up(holding);
      holding = holding === 'KeyD' ? 'KeyA' : 'KeyD';
      await page.keyboard.down(holding);
      stuck = 0; prevGap = -1;
    }
  }
  await page.keyboard.up(holding);
  expect(sawWalk, 'the mirrored walk cels answer the reopened distance').not.toBe('');
  await capture(page, info, 'officer-walk-mirror');

  // The landed punch: the walk is replaced by the approved idle cel at once.
  const punchKey = (await number(page, 'worker-x')) > (await number(page, 'player-x')) ? 'KeyD' : 'KeyA';
  await page.keyboard.down(punchKey);
  for (let i = 0; i < 30 && (await gap(page)) > 220; i++) await page.clock.runFor(80);
  await page.keyboard.up(punchKey);
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(220);
  expect(await number(page, 'worker-hp')).toBeLessThan(240);
  expect(await walkCel(page)).toBe('');
  await capture(page, info, 'officer-walk-hit');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // The standard victory path, its result copy and the Animator chapter stay intact.
  // The spent CPU magazine keeps him walk-only: no further shots threaten the chase.
  await winFightWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#result-copy')).toHaveText('Участковый больше не возражал.');
  const boxerHp = Number((await page.locator('#player-hp').textContent())?.split('/')[0]?.trim());
  // The spent CPU magazine keeps his shots out of the chase; the repeatable
  // shepherd (#644) is the one legal damage source left, and each bite takes
  // exactly 15% of the Boxer's health.
  const bite = Math.round(200 * 0.15);
  expect(hpAfterMagazine - boxerHp, 'the Boxer never heals during the chase').toBeGreaterThanOrEqual(0);
  expect((hpAfterMagazine - boxerHp) % bite, 'only whole shepherd bites join the blocked chips').toBe(0);
  expect(boxerHp).toBeGreaterThan(0);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-result.png') });
  await page.screenshot({ path: info.outputPath('officer-result-full.png') });
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'animator');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'animator');
  await page.screenshot({ path: info.outputPath('animator-chapter-full.png') });
  expect(errors).toEqual([]);
});

test('an Officer art failure keeps the recovery card and the normal retry loads the same fight', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'story route recovery contract');
  test.setTimeout(240_000);
  await reachWorkerFight(page);
  await winFightWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await page.locator('#fight-continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');

  // The Officer's second cel fails only on the first fight load; the retry passes.
  let failed = false;
  await page.route('**/art/fight/officer-1.webp', async route => {
    if (failed) { await route.continue().catch(() => undefined); return; }
    failed = true;
    await route.abort();
  });
  await skipIntro(page);
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#retry')).toBeVisible();
  await expect(page.locator('#quit')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');

  await page.locator('#retry').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  // The guard rises before the first live second, exactly like the story route.
  await page.keyboard.down('KeyL');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  // The retried fight reloads the same armed encounter: the CPU magazine burns
  // out through the held guard before the walk-only behavior is observable.
  await burnCpuMagazine(page, null);
  // The spent CPU holds his band; pressing in without body contact makes him
  // back off along his walk cels.
  await page.keyboard.down('KeyD');
  let retreat = '';
  for (let i = 0; i < 60 && retreat === ''; i++) {
    await page.clock.runFor(60);
    retreat = await walkCel(page);
  }
  await page.keyboard.up('KeyD');
  expect(retreat, 'the pressed-into CPU retreats along his walk cels').not.toBe('');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-recovery.png') });
});
