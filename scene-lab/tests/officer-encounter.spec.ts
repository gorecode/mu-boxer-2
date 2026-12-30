import { copyFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expectMagazine } from './magazine-hud.ts';
import { pinRoundSeed } from './round-seed.ts';
import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { campaignStorageKey, encodeCampaign } from '../src/game/campaign.ts';
import { flashCorePixels, straightMuzzle } from './muzzle-flash.ts';
import { verificationDirectory } from './verification-frames.ts';

const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const number = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));
const walkCel = async (page: Page) => (await arena(page).getAttribute('data-worker-walk-cel')) ?? '';
const workerAction = async (page: Page) => (await arena(page).getAttribute('data-worker-action')) ?? '';
const phase = (page: Page) => arena(page).getAttribute('data-phase');

/** The standing melee kit the campaign policy can answer with, including the mid-range closing lunge (#695, #734). */
const STANDING = ['lightLeft', 'lightRight', 'baton', 'batonReturn', 'batonUpperStand', 'officerLeadKick', 'officerRearKick', 'batonLunge'];
/** The crouching kit the campaign policy can answer a held crouch with (#696). */
const CROUCHING = ['officerCrouchPunch', 'officerCrouchKick', 'officerSweep', 'batonUpper'];
/** The committed evidence of this task when the capture run asks for it. */
const shots = () => verificationDirectory(test.info(), 'issue-695', 'shots');
const crouchShots = () => verificationDirectory(test.info(), 'issue-696', 'shots');
const lungeShots = () => verificationDirectory(test.info(), 'issue-734', 'shots');
const CAPTURED = new Set(['officer-walk-approach', 'officer-shot-story-holstered', 'officer-melee-answer']);

/** The longest uninterrupted forward walk C run in the collected cel labels. */
function longestWalkRun(cels: string[]): string[] {
  let best: string[] = [], run: string[] = [];
  for (const cel of cels) {
    if (run.length === 0 || Number(cel) === (Number(run[run.length - 1]) + 1) % 6) run.push(cel);
    else run = [cel];
    if (run.length > best.length) best = [...run];
  }
  return best;
}

type Settings = { locale: 'ru' | 'en'; difficulty: 'street' | 'warmup' };

async function openGame(page: Page, renderScale: 0.25 | 1 = 1, settings: Settings = { locale: 'ru', difficulty: 'warmup' }): Promise<void> {
  await page.addInitScript(options => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, ...options, soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })), settings);
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  // Pixel and approved capture routes stay 1:1; behavioral routes may shrink only the backing store.
  await page.goto(`${origin}/game.html?renderScale=${renderScale}`);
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

/** Holds the Boxer into the Officer and throws jabs until the round result appears.
 * A live shepherd (#825) pauses the pressure on a held facing guard: its bite
 * stays a harmless snap while the dog runs, and the jabs resume once it left. */
async function winFightWithKeys(page: Page): Promise<void> {
  let guarded = true;
  await page.keyboard.down('KeyL');
  for (let i = 0; i < 400; i++) {
    if (await phase(page) !== 'fighting') break;
    const dog = (await arena(page).getAttribute('data-worker-dog')) ?? '';
    const needGuard = dog !== '';
    if (needGuard !== guarded) {
      guarded = needGuard;
      if (guarded) await page.keyboard.down('KeyL');
      else await page.keyboard.up('KeyL');
    }
    if (guarded) { await page.clock.runFor(60); continue; }
    const px = await number(page, 'player-x'), wx = await number(page, 'worker-x');
    const key = wx >= px ? 'KeyD' : 'KeyA';
    await page.keyboard.up(key === 'KeyD' ? 'KeyA' : 'KeyD');
    await page.keyboard.down(key);
    await page.clock.runFor(120);
    await page.keyboard.press('KeyJ');
    await page.clock.runFor(220);
  }
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
  await page.clock.runFor(3000);
}

/** Resumes the saved precinct chapter through its real menu and opening cutscene. */
async function continueToPrecinct(page: Page, renderScale: 0.25 | 1 = 1, settings?: Settings): Promise<void> {
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: campaignStorageKey, value: encodeCampaign('precinct'),
  });
  await openGame(page, renderScale, settings);
  await expect(page.locator('#continue')).toBeVisible();
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
}

/** Skips the current precinct cutscene and enters its live fight under a facing guard. */
async function enterOfficerFight(page: Page): Promise<void> {
  await skipIntro(page);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  // The guard rises before the first live second: the CPU's opening band shot
  // must meet a held facing guard, not an unguarded Boxer (#521).
  await page.keyboard.down('KeyL');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

async function reachOfficerFight(page: Page): Promise<void> {
  await reachWorkerFight(page);
  await winFightWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await page.locator('#fight-continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await enterOfficerFight(page);
}

async function reachSavedOfficerFight(page: Page): Promise<void> {
  await continueToPrecinct(page);
  await enterOfficerFight(page);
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
    action: await workerAction(page),
    cameraScale: await arena(page).getAttribute('data-camera-scale'),
    ammo: await arena(page).getAttribute('data-worker-ammo'),
    shotKind: await arena(page).getAttribute('data-shot-kind'),
    shotX: await arena(page).getAttribute('data-shot-x'), shotY: await arena(page).getAttribute('data-shot-y'),
    shotDistance: await arena(page).getAttribute('data-shot-distance'),
    time: await number(page, 'time'), phase: await phase(page),
  }, null, 1));
  if (process.env.CAPTURE_OFFICER_LUNGE === '1' && name === 'story-policy-lunge') {
    for (const suffix of ['.png', '-full.png', '-canvas.png', '.json']) {
      copyFileSync(info.outputPath(`${name}${suffix}`), path.join(lungeShots(), `${name}${suffix}`));
    }
  }
  if (process.env.CAPTURE_OFFICER_MELEE === '1' && CAPTURED.has(name)) {
    const suffixes = name === 'officer-melee-answer' ? ['.png', '-full.png', '-canvas.png', '.json'] : ['.png', '-full.png', '.json'];
    for (const suffix of suffixes) {
      copyFileSync(info.outputPath(`${name}${suffix}`), path.join(shots(), `${name}${suffix}`));
    }
  }
}

/**
 * Alternate jab pressure and facing guard so the Officer gets room to use
 * his spaced gun and dog cadence while the Boxer survives the magazine.
 */
async function burnCpuMagazine(page: Page, info: TestInfo | null, onLunge?: () => Promise<void>): Promise<number> {
  const startAmmo = Number((await arena(page).getAttribute('data-worker-ammo')) ?? 6);
  let ammo = startAmmo;
  let released = 0;
  let captured = false;
  let capturedFlight = false;
  let lunge = false;
  let guarded = true;
  let keyGuard = true;
  const setGuard = async (on: boolean): Promise<void> => {
    if (on === keyGuard) return;
    keyGuard = on;
    if (on) {
      await page.keyboard.up('KeyD');
      await page.keyboard.down('KeyL');
    } else {
      await page.keyboard.up('KeyL');
    }
  };
  await setGuard(true);
  // The paced window: once the shared gun cooldown has run out since the last
  // observed release, the CPU gets a guarded pause in which his ready gun (or
  // his close kit) may act once before the jab lock returns. Once his health
  // runs low the pressure is held back entirely, so the story CPU stays alive
  // to spend the whole magazine before the close answer and the chase.
  let lockUntil = -1;
  let lastReleaseAt = -10;
  let windowOpenedAt = 0;
  let nextJabAt = 0;
  for (let i = 0; i < 3600 && ammo > 0; i++) {
    if (await phase(page) !== 'fighting') break;
    const t = await number(page, 'time');
    const dog = (await arena(page).getAttribute('data-worker-dog')) ?? '';
    const action = await workerAction(page);
    if (!lunge && onLunge && action === 'batonLunge') {
      lunge = true;
      await onLunge();
      continue;
    }
    const wantGuard = dog !== '' || action !== '' || t < lockUntil || t >= lastReleaseAt + 2.6;
    const holdFire = Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim()) <= 120;
    if (wantGuard !== guarded) {
      guarded = wantGuard;
      if (guarded) windowOpenedAt = t;
    }
    const px = await number(page, 'player-x'), wx = await number(page, 'worker-x');
    const gap = Math.abs(wx - px);
    const toward = wx >= px ? 'KeyD' : 'KeyA';
    if (guarded || holdFire) {
      // Let the meter recover between threats and release after a guard break.
      const meter = Number(await page.locator('#player-guard').getAttribute('aria-valuenow'));
      await setGuard(meter > 0 && (dog !== '' || action !== '' || await number(page, 'shots') > 0));
      // An empty window: the CPU declined to act for 1.4 s, so the lock returns.
      if (guarded && action === '' && t >= windowOpenedAt + 1.4) lockUntil = t + 1.2;
      // Short slices still catch the 50 ms flash on the release frame itself.
      await page.clock.runFor(captured ? 30 : 16);
    } else {
      await setGuard(false);
      if (gap > 330) {
        await page.keyboard.down(toward);
        await page.clock.runFor(50);
        await page.keyboard.up(toward);
      } else if (t >= nextJabAt) {
        // One spaced jab: it staggers the CPU out of his punish follow-ups and
        // keeps the story seat alive to spend the rest of the magazine.
        await page.keyboard.press('KeyJ');
        nextJabAt = t + 1.8;
        await page.clock.runFor(160);
      } else {
        await page.clock.runFor(60);
      }
    }
    const next = Number((await arena(page).getAttribute('data-worker-ammo')) ?? ammo);
    if (next < ammo) {
      released++;
      lastReleaseAt = t;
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
    if (info && captured && !capturedFlight && Number(await arena(page).getAttribute('data-shot-distance') ?? 0) >= 80) {
      await capture(page, info, 'officer-shot-story-flight');
      capturedFlight = true;
    }
  }
  await setGuard(true);
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyD');  expect(released, 'the paced CPU empties the rest of its magazine into the guard').toBe(startAmmo);
  expect(ammo).toBe(0);
  await expect(arena(page)).toHaveAttribute('data-worker-ammo', '0');
  return Number((await page.locator('#player-hp').textContent())?.split('/')[0]?.trim());
}

test('the Officer loss counts shot and dog blocks, then teaches a low guard reset through all six shots', async ({ page }, info) => {
  test.setTimeout(150_000);
  const mobile = info.project.name === 'mobile';
  const locale = mobile ? 'ru' : 'en';
  const portrait = { width: 320, height: 568 };
  await page.setViewportSize(portrait);
  await pinRoundSeed(page, 1);
  await continueToPrecinct(page, 0.25, { difficulty: 'street', locale });
  await skipIntro(page);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  const ammo = page.locator('#worker-ammo');
  const guard = page.locator('#player-guard');
  const health = page.locator('#player-health');
  const restart = page.locator('#restart');
  const blocks = page.locator('#result-stats b').nth(1);
  async function checkAmmo(count: number) {
    await expect(arena(page)).toHaveAttribute('data-worker-ammo', String(count));
    await expect(ammo).toHaveAccessibleName(locale === 'ru' ? 'Патроны: УЧАСТКОВЫЙ' : 'Rounds left: OFFICER');
    await expect(page.locator('#player-ammo')).toBeHidden();
    for (const viewport of [{ width: 844, height: 390 }, portrait]) {
      await page.setViewportSize(viewport);
      await expectMagazine(ammo, count);
    }
  }

  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyL');
  await page.clock.runFor(1700);
  await checkAmmo(6);
  for (let n = 0; n < 60 && !(await arena(page).getAttribute('data-worker-dog'))?.endsWith(':guard'); n++) {
    await page.clock.runFor(80);
  }
  await expect(arena(page)).toHaveAttribute('data-worker-dog', /:guard$/);
  await expect(health).toHaveAttribute('aria-valuenow', '200');
  await expect(guard).toHaveAttribute('aria-valuenow', '65');
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(11_000);
  await expect(blocks).toHaveText('2');
  const advice = page.locator('#result-copy');
  await expect(advice).toHaveText(locale === 'ru'
    ? /Присядь и держи блок.*Пробили защиту.*Отпусти только блок.*шкала пойдёт вверх.*зажми его снова.*После 6 выстрелов сближайся/
    : /Crouch and block.*guard breaks.*stay low and release block.*Block again.*meter starts to refill.*After 6 shots, close in/);
  await expect(advice).toBeInViewport({ ratio: 1 });
  await expect(restart).toBeInViewport({ ratio: 1 });
  async function retry() {
    if (mobile) await restart.tap();
    else await restart.click();
    await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
    await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  }
  await retry();
  await expect(guard).toHaveAttribute('aria-valuenow', '100');
  await expect(health).toHaveAttribute('aria-valuenow', '200');
  await checkAmmo(6);
  await page.clock.runFor(10_000);
  await expect(blocks).toHaveText('0');

  await retry();
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyL');
  let blocking = true;
  let sawBreak = false;
  for (let n = 0; n < 200 && await number(page, 'worker-ammo') !== 0; n++) {
    await page.clock.runFor(120);
    const ready = Number(await guard.getAttribute('aria-valuenow')) > 0;
    if (blocking === ready) continue;
    blocking = ready;
    if (ready) await page.keyboard.down('KeyL');
    else {
      await page.keyboard.up('KeyL');
      if (!sawBreak) await checkAmmo(3);
      sawBreak = true;
    }
  }
  expect(sawBreak).toBe(true);
  await page.clock.runFor(350);
  await checkAmmo(0);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(Number(await health.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
});

test('the campaign Officer walks in, holds, spends the magazine and answers at close range', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard story route with canvas evidence');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await reachOfficerFight(page);
  await expect(arena(page)).toHaveAttribute('data-render-scale', '1');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await expect(page.locator('.worker-hud strong')).toHaveText('УЧАСТКОВЫЙ');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await expect(page.locator('#arena')).toHaveAttribute('aria-label', 'Бой: Боксёр против Участкового.');
  // The officer seat shows the authoritative magazine (#521); the Boxer seat shows none.
  await expect(page.locator('#worker-ammo')).toBeVisible();
  await expect(page.locator('#player-ammo')).toBeHidden();
  await expect(page.locator('#worker-ammo-value')).toHaveText(/[0-6]/);

  // Approach before the shot band opens: the Boxer falls back to his own wall and
  // the Officer follows on the approved walk C cels while the distance is open.
  // The guard is lowered for the retreat and raised again at the wall, so the CPU's
  // first ranged answer meets a held facing guard.
  await page.keyboard.up('KeyL');
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 40 && (await number(page, 'player-x')) > 225; i++) await page.clock.runFor(60);
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyL');
  const officerStartX = await number(page, 'worker-x');
  const approachCels: string[] = [];
  let approachCaptured = false;
  let walkedAtAll = '';
  for (let i = 0; i < 400; i++) {
    await page.clock.runFor(60);
    const cel = await walkCel(page);
    if (cel !== '') {
      walkedAtAll = cel;
      if (approachCels[approachCels.length - 1] !== cel) approachCels.push(cel);
      if (!approachCaptured && officerStartX - (await number(page, 'worker-x')) > 120) {
        await capture(page, info, 'officer-walk-approach');
        approachCaptured = true;
      }
      if (officerStartX - (await number(page, 'worker-x')) > 200) break;
    }
  }
  expect(walkedAtAll, 'the officer follows the reopened distance on his walk cels').not.toBe('');
  expect(approachCaptured, 'the approach frame is captured while the walk C cels play').toBe(true);
  const approachRun = longestWalkRun(approachCels);
  expect(approachRun.length, approachCels.join(',')).toBeGreaterThan(1);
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

  // The Boxer parks in a facing guard and burns the CPU magazine through blocked shots.
  const hpAfterMagazine = await burnCpuMagazine(page, info, async () => {
    await page.clock.runFor(340);
    expect(await arena(page).getAttribute('data-worker-action'), 'the captured frame belongs to the policy lunge').toBe('batonLunge');
    await capture(page, info, 'story-policy-lunge');
  });
  // Any separately landed shepherd or melee hit can still spend HP.
  expect(hpAfterMagazine).toBeGreaterThan(0);
  expect(hpAfterMagazine).toBeLessThanOrEqual(200);
  // The holster is fast: the officer is back on his idle cel right after the last one.
  // Keep the guard up through that slice. The longer Warmup cadence (#712) can
  // still have the shepherd in the bite when the last cartridge leaves.
  await page.keyboard.down('KeyL');
  await page.clock.runFor(400);
  expect(await walkCel(page)).toBe('');
  await capture(page, info, 'officer-shot-story-holstered');

  // Mid and close range with the magazine spent: the named policy keeps the gun
  // and the dog ahead of the walk, but answers the closing Boxer with its own
  // standing kit instead of retreating forever (#695). Its mid-range opening is
  // captured separately while the magazine is being spent (#734). After the
  // paced burn the Boxer holds a facing guard at reach: both specials are
  // cooling, so the standing answer starts against the guard and the frame is
  // the real start of that answer.
  let melee = '';
  await page.keyboard.down('KeyL');
  for (let i = 0; i < 300 && melee === '' && await phase(page) === 'fighting'; i++) {
    await page.clock.runFor(40);
    const action = await workerAction(page);
    if (STANDING.includes(action)) melee = action;
  }
  expect(melee, 'the spent close Officer starts a genuine standing melee action').not.toBe('');
  expect(STANDING).toContain(melee);
  await page.clock.runFor(40);
  melee = await workerAction(page);
  expect(STANDING, 'the captured frame is still the started standing action').toContain(melee);
  await capture(page, info, 'officer-melee-answer');
  // The exchange settles under the held guard while the depleted magazine stays empty.
  for (let i = 0; i < 120 && (await workerAction(page)) !== ''; i++) await page.clock.runFor(20);
  await page.keyboard.up('KeyL');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-worker-ammo', '0');
  const hpAfterExchange = Number((await page.locator('#player-hp').textContent())?.split('/')[0]?.trim());
  expect(hpAfterExchange, 'the Boxer survives the close answer').toBeGreaterThan(0);
  expect(hpAfterExchange, 'the Boxer does not heal after the magazine runs out').toBeLessThanOrEqual(hpAfterMagazine);
  expect(errors).toEqual([]);
});

test('an Officer art failure keeps the recovery card and the normal retry loads the same fight', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'story route recovery contract');
  test.setTimeout(240_000);
  await continueToPrecinct(page, 0.25);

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
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'precinct');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-render-scale', '0.25');
  await expect(arena(page)).toHaveAttribute('data-worker-ammo', '6');
  await expect(page.locator('#worker-ammo-value')).toHaveText('6');
  // The guard rises before the first live second, exactly like the story route.
  await page.keyboard.down('KeyL');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  // The complete magazine and the spent close answer stay in the full encounter
  // witness above. Retry needs only one genuine release from its fresh gun.
  for (let i = 0; i < 400 && (await number(page, 'worker-ammo')) === 6; i++) await page.clock.runFor(10);
  await expect(arena(page)).toHaveAttribute('data-worker-ammo', '5');
  await expect(arena(page)).toHaveAttribute('data-shot-owner', 'worker');
  await expect(arena(page)).toHaveAttribute('data-shot-kind', 'shot');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');
  expect(await number(page, 'shot-x'), 'the released shot starts ahead of the left-facing muzzle')
    .toBeLessThan(await number(page, 'worker-x'));
  await page.keyboard.up('KeyL');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('officer-recovery.png') });
});

/** The committed #696 evidence of one in-game crouching decision. */
async function captureCrouch(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${name}.png`) });
  await page.screenshot({ path: info.outputPath(`${name}-full.png`) });
  writeFileSync(info.outputPath(`${name}.json`), JSON.stringify({
    playerX: await number(page, 'player-x'), playerY: await number(page, 'player-y'),
    playerBlock: await arena(page).getAttribute('data-player-block'),
    playerReaction: await arena(page).getAttribute('data-player-reaction'),
    workerX: await number(page, 'worker-x'), workerY: await number(page, 'worker-y'),
    workerAction: await workerAction(page), workerCel: await arena(page).getAttribute('data-worker-cel'),
    workerActionTime: await arena(page).getAttribute('data-worker-action-time'),
    workerPose: await arena(page).getAttribute('data-worker-pose'), workerFacing: await number(page, 'worker-facing'),
    workerAmmo: await arena(page).getAttribute('data-worker-ammo'),
    time: await number(page, 'time'), phase: await phase(page),
  }, null, 1));
  if (process.env.CAPTURE_OFFICER_CROUCH === '1') {
    for (const suffix of ['.png', '-full.png', '.json']) {
      copyFileSync(info.outputPath(`${name}${suffix}`), path.join(crouchShots(), `${name}${suffix}`));
    }
  }
}

test('the spent campaign Officer enters the crouch and answers a held low guard', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard story route with canvas evidence');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await reachSavedOfficerFight(page);
  await expect(arena(page)).toHaveAttribute('data-render-scale', '1');
  await burnCpuMagazine(page, null);
  await page.clock.runFor(400);

  // Walk the Boxer in until both boxes sit inside the crouching answer band,
  // then present the held low guard: Down keeps the crouch and Block keeps it
  // facing the Officer. A held block does not walk, so the approach is made
  // without it; the guard rises on the spot. Nothing is injected into the CPU
  // seat; the loop only observes its own policy output.
  await page.keyboard.down('KeyD');
  let reached = false;
  for (let i = 0; i < 600; i++) {
    await page.clock.runFor(50);
    const px = await number(page, 'player-x'), wx = await number(page, 'worker-x');
    if (Math.abs(wx - px) <= 310) { reached = true; break; }
  }
  await page.keyboard.up('KeyD');
  expect(reached, 'the Boxer reaches the crouching answer band').toBe(true);
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyL');

  let action = '';
  for (let i = 0; i < 600 && action === ''; i++) {
    await page.clock.runFor(50);
    const current = await workerAction(page);
    if (CROUCHING.includes(current)) action = current;
  }
  expect(action, 'the CPU starts a shipped crouching action from its own policy').not.toBe('');
  expect(action, 'the held low guard takes the overhead crouching launcher').toBe('batonUpper');
  expect(await arena(page).getAttribute('data-player-block'), 'the Boxer still holds the low guard the decision answers').toBe('low');
  // The captured frame is the launcher's own rise from the crouch; the low guard
  // is still held by the Boxer, so the shot shows a real CPU decision, not a
  // staged action.
  await captureCrouch(page, info, 'officer-crouch-answer');
  await page.clock.runFor(120);
  await captureCrouch(page, info, 'officer-crouch-rise');
  let lifted = await number(page, 'player-y') > 0;
  for (let i = 0; i < 80 && (await workerAction(page)) !== ''; i++) {
    if (await number(page, 'player-y') > 0) lifted = true;
    await page.clock.runFor(20);
  }
  if (await number(page, 'player-y') > 0) lifted = true;
  await page.keyboard.up('KeyS');
  await page.clock.runFor(60);
  // The launcher finishes upright: no live action and the standing idle pose
  // (the Officer's crouch state pose is 11); its first hit visibly lifted the
  // Boxer during the cast, and the extended recovery now lets him land.
  expect(await workerAction(page)).toBe('');
  await captureCrouch(page, info, 'officer-crouch-upright');
  expect(await arena(page).getAttribute('data-worker-pose'), 'the finished launcher leaves the standing idle pose').toMatch(/^[01]$/);
  expect(lifted, 'the launcher visibly lifts the Boxer').toBe(true);
  await page.keyboard.up('KeyL');
  expect(errors).toEqual([]);
});
