import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { combatData } from '../src/fight/combat-data.ts';
import { driveToTimeUp, waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { expectMagazine } from './magazine-hud.ts';
import { harness } from '../browser-harness.ts';
import { chooseCpuOpponent, confirmArenaStep } from './versus-arena-step.ts';

/**
 * Issue #572: the versus HUD paints each shot-capable seat's round magazine
 * through the shared ammo row — the same contract the solo fight host keeps
 * (#521). Only the seats whose seated fighter declares the shot show the row;
 * every release, hit or miss, decrements only the firing seat; a pause keeps
 * the counts, zero stays visible and a new round refills both magazines.
 * Real keyboard chords on the shared keyboard, the fake clock advances the
 * round. The shot band is muzzle.ahead … muzzle.ahead + range: the Officers'
 * opening 740 gap is a hit, walking past 788.32 makes the same release miss.
 */
const origin = harness.previewBase;
const magazine = combatData.shot.magazine;
// The Officer inherits the worker vitals (fighters.ts `vitals: 'worker'`): 240 hp in either seat.
const officerMaxHp = combatData.fighters.worker.hp;
// The Boxer keeps the player vitals: 200 hp in either seat.
const boxerMaxHp = combatData.fighters.player.hp;
const shotHitDamage = Math.round(officerMaxHp * combatData.shot.hitShare);
const bandFar = combatData.shot.muzzle.ahead + combatData.shot.range;
const arena = (page: Page) => page.locator('#arena');
const ammo = async (page: Page, seat: 'player' | 'worker'): Promise<string> =>
  (await arena(page).getAttribute(`data-${seat}-ammo`)) ?? '';
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());
const gap = async (page: Page): Promise<number> =>
  Number(await arena(page).getAttribute('data-worker-x')) - Number(await arena(page).getAttribute('data-player-x'));

const settings = (locale: 'ru' | 'en'): string => JSON.stringify({
  version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
});

/** One versus launch with an explicit per-seat character and mode, frozen fake clock. */
async function openLineup(page: Page, locale: 'ru' | 'en', p1: string, p2: string, mode: 'two' | 'cpu' = 'two', renderScale: '0.25' | '1' = '0.25'): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(locale));
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=${renderScale}&lang=${locale}`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator(mode === 'cpu' ? '#versus-mode-cpu' : '#versus-mode-two').click();
  // Seat first, card second: the pointer seat follows the last clicked seat button.
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1}`).click();
  if (mode === 'two') {
    await page.locator('#versus-seat-p2').click();
    await page.locator(`#versus-card-${p2}`).click();
    await page.locator('#versus-ready-p1').click();
    await page.locator('#versus-ready-p2').click();
    await confirmArenaStep(page);
  } else {
    // The CPU pick is the visit's second answer: own fighter, then the opponent.
    await page.locator('#versus-ready-p1').click();
    await chooseCpuOpponent(page, p2);
    await confirmArenaStep(page);
  }
  await expect(page.locator('body')).toHaveAttribute('data-lineup', `${p1}-${p2}`);
  for (let i = 0; i < 100 && (await arena(page).getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** P1's keyboard chord at a right-facing seat: back A → forward D + light J. */
async function fireP1(page: Page): Promise<void> {
  await page.keyboard.down('KeyA');
  await page.clock.runFor(60);
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(80);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyJ');
}

/** P2's keyboard chord at a left-facing seat: back ArrowRight → forward ArrowLeft + light Numpad7. */
async function fireP2(page: Page): Promise<void> {
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(60);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.down('Numpad7');
  await page.clock.runFor(80);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('Numpad7');
}

/** The downward aim's forward → back + light chord at either facing. */
async function fireDown(page: Page, seat: 'p1' | 'p2'): Promise<void> {
  const forward = seat === 'p1' ? 'KeyD' : 'ArrowLeft';
  const back = seat === 'p1' ? 'KeyA' : 'ArrowRight';
  const light = seat === 'p1' ? 'KeyJ' : 'Numpad7';
  await page.keyboard.down(forward);
  await page.clock.runFor(60);
  await page.keyboard.up(forward);
  await page.clock.runFor(60);
  await page.keyboard.down(back);
  await page.keyboard.down(light);
  await page.clock.runFor(80);
  await page.keyboard.up(back);
  await page.keyboard.up(light);
}

/** Captures the real Versus canvas 90 ms after the selected seat releases. */
async function captureFlight(page: Page, info: TestInfo, seat: 'p1' | 'p2', name: string): Promise<void> {
  const slot = seat === 'p1' ? 'player' : 'worker';
  const opening = Number(await ammo(page, slot));
  for (let i = 0; i < 100 && Number(await ammo(page, slot)) === opening; i++) await page.clock.runFor(16);
  expect(Number(await ammo(page, slot)), `${seat} released one cartridge`).toBe(opening - 1);
  const releaseTime = await arena(page).getAttribute('data-time');
  await page.clock.runFor(90);
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
  writeFileSync(info.outputPath(`${name}.json`), JSON.stringify({
    seat, releaseTime, captureTime: await arena(page).getAttribute('data-time'),
    action: await arena(page).getAttribute(`data-${slot}-action`), ammo: await ammo(page, slot),
  }, null, 2));
}

/** Lets the fired seat finish the 330 ms action and the release settle. */
async function recover(page: Page): Promise<void> {
  // The shared cooldown between releases runs out with the holster; the ride-out
  // follows the catalog wait so a retune cannot desync the drill (#645).
  await page.clock.runFor(combatData.cooldowns.shot * 1000 + 200);
}

/** Walks P1 (forward KeyD, back KeyA) until the seat gap satisfies the probe. */
async function walkP1(page: Page, direction: 'KeyD' | 'KeyA', until: (gap: number) => boolean): Promise<void> {
  for (let i = 0; i < 100 && !until(await gap(page)); i++) {
    await page.keyboard.down(direction);
    await page.clock.runFor(300);
    await page.keyboard.up(direction);
  }
  expect(until(await gap(page)), 'P1 reached the probed gap').toBe(true);
}

test('the Officer mirror paints both magazines and each release spends only the firing seat', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard seats are set explicitly');
  test.setTimeout(180_000);
  await openLineup(page, 'ru', 'officer', 'officer', 'two', '1');
  // Both seats own the shot: both rows show the full magazine with the seated fighter's name.
  await expect(page.locator('#player-ammo')).toBeVisible();
  await expect(page.locator('#worker-ammo')).toBeVisible();
  await expect(page.locator('#player-ammo-value')).toHaveText(String(magazine));
  await expect(page.locator('#worker-ammo-value')).toHaveText(String(magazine));
  expect(await ammo(page, 'player')).toBe(String(magazine));
  expect(await ammo(page, 'worker')).toBe(String(magazine));
  expect(await page.locator('#player-ammo').getAttribute('aria-label')).toBe('Патроны: УЧАСТКОВЫЙ');
  expect(await page.locator('#worker-ammo').getAttribute('aria-label')).toBe('Патроны: УЧАСТКОВЫЙ');

  const initialViewport = page.viewportSize()!;
  for (const [width, height] of [[320, 568], [844, 390], [1366, 768], [195, 422], [488, 640]]) {
    await page.setViewportSize({ width, height });
    for (const seat of ['player', 'worker']) await expectMagazine(page.locator(`#${seat}-ammo`), magazine);
  }
  await page.setViewportSize(initialViewport);

  // P1 fires from the opening in-range gap: his magazine spends one, P2's stays
  // full, and only the non-firing seat takes the hit.
  await fireP1(page);
  await captureFlight(page, info, 'p1', 'versus-straight-right');
  await recover(page);
  expect(await ammo(page, 'player')).toBe(String(magazine - 1));
  expect(await ammo(page, 'worker')).toBe(String(magazine));
  await expect(page.locator('#player-ammo-value')).toHaveText(String(magazine - 1));
  expect(await hp(page, 'worker'), 'the hit landed on the non-firing seat').toBe(officerMaxHp - shotHitDamage);
  expect(await hp(page, 'player')).toBe(officerMaxHp);

  // The hit knocked P2 back out of the band; P1 closes in before P2 answers.
  await walkP1(page, 'KeyD', distance => distance <= bandFar - 100);
  // P2 answers through his own chord: only his magazine moves, P1 takes the hit.
  await fireP2(page);
  await captureFlight(page, info, 'p2', 'versus-straight-left');
  await recover(page);
  expect(await ammo(page, 'worker')).toBe(String(magazine - 1));
  expect(await ammo(page, 'player')).toBe(String(magazine - 1));
  expect(await hp(page, 'player'), 'the P2 hit landed on P1').toBe(officerMaxHp - shotHitDamage);
  expect(await hp(page, 'worker')).toBe(officerMaxHp - shotHitDamage);

  // The pause keeps both counts; the resume keeps spending from them.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  expect(await ammo(page, 'player')).toBe(String(magazine - 1));
  expect(await ammo(page, 'worker')).toBe(String(magazine - 1));
  await expect(page.locator('#player-ammo-value')).toHaveText(String(magazine - 1));
  await expect(page.locator('#worker-ammo-value')).toHaveText(String(magazine - 1));
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await ammo(page, 'player')).toBe(String(magazine - 1));
  expect(await ammo(page, 'worker')).toBe(String(magazine - 1));
});

test('the descending tracer is visible from both human seats in Versus', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard seats are set explicitly');
  test.setTimeout(180_000);
  await openLineup(page, 'ru', 'officer', 'officer', 'two', '1');
  await fireDown(page, 'p1');
  await captureFlight(page, info, 'p1', 'versus-down-right');
  await recover(page);
  expect(await ammo(page, 'player')).toBe(String(magazine - 1));
  await fireDown(page, 'p2');
  await captureFlight(page, info, 'p2', 'versus-down-left');
  await recover(page);
  expect(await ammo(page, 'worker')).toBe(String(magazine - 1));
});

test('a miss still spends the firing seat alone and zero stays visible', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard seats are set explicitly');
  test.setTimeout(180_000);
  await openLineup(page, 'ru', 'officer', 'officer');
  // P1 backs out well past the shot band: the release misses.
  await walkP1(page, 'KeyA', distance => distance >= bandFar + 120);
  await fireP1(page);
  await recover(page);
  expect(await ammo(page, 'player')).toBe(String(magazine - 1));
  expect(await hp(page, 'worker'), 'the out-of-band release hit nothing').toBe(officerMaxHp);
  expect(await ammo(page, 'worker')).toBe(String(magazine));

  // The whole magazine drains on misses; the row keeps showing the empty state.
  for (let left = magazine - 1; left > 0; left--) {
    await fireP1(page);
    await recover(page);
    expect(await ammo(page, 'player'), `the miss still spent one cartridge (shot ${magazine - left})`).toBe(String(left - 1));
  }
  expect(await ammo(page, 'worker')).toBe(String(magazine));
  expect(await hp(page, 'worker')).toBe(officerMaxHp);
  await expect(page.locator('#player-ammo')).toBeVisible();
  await expectMagazine(page.locator('#player-ammo'), 0);
  const emptyRow = await page.evaluate(() => document.querySelector('#player-ammo')?.parentElement?.classList.contains('empty-ammo'));
  expect(emptyRow, 'the empty magazine reads in the empty state').toBe(true);
  // No mid-round refill: the magazine stays empty while the round runs.
  await page.clock.runFor(2000);
  expect(await ammo(page, 'player')).toBe('0');
});

test('a close guarded shot consumes 35 guard points without damaging HP (#762)', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard seats are set explicitly');
  test.setTimeout(180_000);
  await openLineup(page, 'ru', 'officer', 'boxer');
  // Fine taps: the muzzle-inside band is narrow — past the defender's center
  // (188.32 ahead) yet still inside the standing envelope, which reaches about
  // 47 px past it at the muzzle height (#762).
  for (let i = 0; i < 100 && (await gap(page)) > 170; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(50);
    await page.keyboard.up('KeyD');
  }
  const closeGap = await gap(page);
  expect(closeGap, 'the muzzle sits past the defender center: a start-side facing test reverses here').toBeLessThan(combatData.shot.muzzle.ahead);
  expect(closeGap, 'the muzzle still overlaps the standing hurt envelope').toBeGreaterThan(combatData.shot.muzzle.ahead - 47);
  // The Boxer holds the standing guard through the windup and the arrival.
  await page.keyboard.down('Numpad5');
  await fireP1(page);
  await recover(page);
  expect(await ammo(page, 'player'), 'the guarded close release spends one cartridge').toBe(String(magazine - 1));
  await expect(page.locator('#worker-ammo'), 'the Boxer owns no shot and paints no magazine').toBeHidden();
  await expect(page.locator('#worker-guard')).toHaveAttribute('aria-valuenow', '65');
  expect(await hp(page, 'worker')).toBe(boxerMaxHp);
  await page.keyboard.up('Numpad5');
  expect(await hp(page, 'player')).toBe(officerMaxHp);
});

test('only shot-capable seats show ammunition in mixed and CPU lineups', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard seats are set explicitly');
  test.setTimeout(180_000);
  // The story pair owns no shot: both rows stay hidden with no count.
  await openLineup(page, 'ru', 'worker', 'boxer');
  await expect(page.locator('#player-ammo')).toBeHidden();
  await expect(page.locator('#worker-ammo')).toBeHidden();
  expect(await ammo(page, 'player')).toBe('');
  expect(await ammo(page, 'worker')).toBe('');

  // The CPU round of the story pair hides them too.
  await openLineup(page, 'ru', 'boxer', 'worker', 'cpu');
  await expect(page.locator('#player-ammo')).toBeHidden();
  await expect(page.locator('#worker-ammo')).toBeHidden();

  // A human Boxer against the CPU Officer: only the CPU seat paints the magazine.
  // The CPU may spend cartridges on its own pacing during the launch, so the
  // count is read as a live number, not the full magazine.
  await openLineup(page, 'ru', 'boxer', 'officer', 'cpu');
  await expect(page.locator('#player-ammo')).toBeHidden();
  await expect(page.locator('#worker-ammo')).toBeVisible();
  expect(Number(await ammo(page, 'worker'))).toBeGreaterThanOrEqual(0);
  expect(Number(await ammo(page, 'worker'))).toBeLessThanOrEqual(magazine);
  expect(await ammo(page, 'player')).toBe('');
});

test('a new round refills both magazines', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard seats are set explicitly');
  test.setTimeout(240_000);
  await openLineup(page, 'ru', 'officer', 'officer');
  // Both seats spend one cartridge before the clock runs the round out.
  await fireP1(page);
  await recover(page);
  await fireP2(page);
  await recover(page);
  expect(await ammo(page, 'player')).toBe(String(magazine - 1));
  expect(await ammo(page, 'worker')).toBe(String(magazine - 1));
  // The spent magazines survive the round end; the next round loads full ones.
  await driveToTimeUp(page);
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  await expect(page.locator('#player-ammo')).toBeVisible();
  await expect(page.locator('#worker-ammo')).toBeVisible();
  await expect(page.locator('#player-ammo-value')).toHaveText(String(magazine));
  await expect(page.locator('#worker-ammo-value')).toHaveText(String(magazine));
  expect(await ammo(page, 'player')).toBe(String(magazine));
  expect(await ammo(page, 'worker')).toBe(String(magazine));
});
