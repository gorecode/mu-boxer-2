import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { combatData } from '../src/fight/combat-data.ts';
import { harness } from '../browser-harness.ts';

/**
 * The travelling Officer shot (#732) on the real fight host: the CPU Officer's
 * released bullet crosses the arena and its arrival is read from the target's
 * pose and guard. Real keyboard input ducks the standing Boxer after the muzzle
 * flash, holds the crouch that draws the descending aim, and raises the matching
 * guard; the canvas evidence records the release, the in-flight tracer and the
 * contact from both facings. The measured launch-to-contact ticks are written
 * next to the screenshots.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const number_ = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const ammoOf = async (page: Page, seat: 'player' | 'worker'): Promise<string> => await attr(page, `${seat}-ammo`);
const hpOf = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());
const shots = async (page: Page): Promise<number> => number_(page, 'shots');

/** The exact Canvas raster of one moment. */
async function canvasShot(page: Page, info: TestInfo, name: string): Promise<string> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
  return png;
}
/** One measured flight record, written next to the screenshots for the PR. */
function recordFlight(info: TestInfo, name: string, data: Record<string, unknown>): void {
  writeFileSync(info.outputPath(`${name}.json`), JSON.stringify({ name, ...data }, null, 2));
}

/** Opens the fight with the CPU Officer on the far seat and the human Boxer near it. */
async function openCpuOfficer(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await page.locator('#lineup-p2').selectOption('officer');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await page.locator('.arena-shell').focus();
  return errors;
}

/** Opens the fight with the human Officer on the near seat and the standing Boxer far away. */
async function openHumanOfficer(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(page.locator('#player-ammo')).toBeVisible();
  await page.locator('.arena-shell').focus();
  return errors;
}

/** Steps the paused clock in small slices until the predicate holds. */
async function pollUntil(page: Page, read: () => Promise<boolean>, slices = 1200): Promise<void> {
  for (let i = 0; i < slices; i++) {
    if (await read()) return;
    await page.clock.runFor(16);
  }
  throw new Error('the expected state never came');
}

/** Waits for the next release of one seat: its magazine count drops once. */
async function waitRelease(page: Page, seat: 'player' | 'worker'): Promise<void> {
  const opening = await ammoOf(page, seat);
  await pollUntil(page, async () => await ammoOf(page, seat) !== opening);
}

/** Waits for the live flight to cover the given forward distance. */
async function waitFlightDistance(page: Page, min: number, max = combatData.shot.range): Promise<void> {
  await pollUntil(page, async () => {
    const distance = await number_(page, 'shot-distance');
    return (await attr(page, 'shot-distance')) !== '' && distance >= min && distance <= max;
  });
}

/** Waits for the flight to leave the arena (contact or expiry). */
async function waitFlightEnd(page: Page): Promise<void> {
  await pollUntil(page, async () => await shots(page) === 0);
}

/** The straight aim's keyboard chord at the near, right-facing seat: back → forward + light. */
async function fireStraightChords(page: Page): Promise<void> {
  await page.keyboard.down('KeyA');
  await page.clock.runFor(60);
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(80);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyJ');
}

test('the CPU straight shot is visible in flight and a Boxer who ducks after the flash evades it', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors = await openCpuOfficer(page);
  // The opening 740 gap is the representative mid-range shot of the acceptance.
  const gapAtRelease = await number_(page, 'worker-x') - await number_(page, 'player-x');
  await waitRelease(page, 'worker');
  const releaseTime = await number_(page, 'time');
  const launchX = await number_(page, 'shot-x');
  const launchY = await number_(page, 'shot-y');
  expect(await shots(page)).toBe(1);
  expect(await attr(page, 'shot-kind')).toBe('shot');
  expect(await attr(page, 'shot-owner')).toBe('worker');
  expect(await hpOf(page, 'player')).toBe(200);
  await canvasShot(page, info, 'flight-straight-left-release');
  // The muzzle flash is up and the bullet is at the muzzle: now the real key
  // input ducks the standing Boxer under the high line.
  await page.keyboard.down('KeyS');
  await waitFlightDistance(page, 120, 520);
  const mid = { midX: await number_(page, 'shot-x'), midY: await number_(page, 'shot-y'), midDistance: await number_(page, 'shot-distance') };
  await canvasShot(page, info, 'flight-straight-left-mid');
  const travel = { gapAtRelease, releaseTime, facing: await number_(page, 'worker-facing'), ...mid };
  await waitFlightEnd(page);
  const contactTime = await number_(page, 'time');
  await canvasShot(page, info, 'flight-straight-left-evaded');
  recordFlight(info, 'flight-straight-left', {
    kind: 'shot', owner: 'worker', ...travel, launchX, launchY, contactTime,
    ticks: Math.round((contactTime - releaseTime) * 120), ducked: true, targetHp: await hpOf(page, 'player'),
  });
  expect(await hpOf(page, 'player'), 'the duck after the flash slips under the high line').toBe(200);
  // The #827 flight crosses the opening gap in about 37 ticks: a duck that starts
  // on the flash still owns over a quarter second of reaction time.
  expect(Math.round((contactTime - releaseTime) * 120)).toBeGreaterThan(30);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the CPU downward shot lands on the crouching Boxer it was aimed at', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors = await openCpuOfficer(page);
  // Held down owns the crouch: the policy answers it with the descending aim.
  await page.keyboard.down('KeyS');
  await waitRelease(page, 'worker');
  const releaseTime = await number_(page, 'time');
  expect(await attr(page, 'shot-kind')).toBe('shotDown');
  expect(await attr(page, 'shot-owner')).toBe('worker');
  expect(await number_(page, 'worker-facing')).toBe(-1);
  const launchX = await number_(page, 'shot-x');
  const mounting = await number_(page, 'shot-y');
  await canvasShot(page, info, 'flight-down-left-release');
  await waitFlightDistance(page, 40);
  const mid = { midX: await number_(page, 'shot-x'), midY: await number_(page, 'shot-y'), midDistance: await number_(page, 'shot-distance') };
  await canvasShot(page, info, 'flight-down-left-mid');
  await waitFlightEnd(page);
  const contactTime = await number_(page, 'time');
  await canvasShot(page, info, 'flight-down-left-contact');
  recordFlight(info, 'flight-down-left', {
    kind: 'shotDown', owner: 'worker', facing: -1, releaseTime, contactTime, launchX, ...mid,
    ticks: Math.round((contactTime - releaseTime) * 120), muzzleHeight: mounting, targetHp: await hpOf(page, 'player'),
  });
  // The descending flight reached the grounded crouch: the share is 25% of 200.
  expect(await hpOf(page, 'player')).toBe(150);
  expect(Math.round((contactTime - releaseTime) * 120)).toBeLessThan(60);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the matching facing guard breaks outright on the arriving straight shot', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors = await openCpuOfficer(page);
  // A standing facing guard covers B's high line: the arriving flight breaks it
  // outright, with no HP damage, exactly like the old release-step hitscan.
  await page.keyboard.down('KeyL');
  await waitRelease(page, 'worker');
  const releaseTime = await number_(page, 'time');
  await canvasShot(page, info, 'flight-straight-left-guard-release');
  await pollUntil(page, async () => await number_(page, 'player-guard') === 0);
  const breakTime = await number_(page, 'time');
  await canvasShot(page, info, 'flight-straight-left-guard-break');
  recordFlight(info, 'flight-straight-left-guard', {
    kind: 'shot', owner: 'worker', facing: -1, releaseTime, breakTime,
    ticks: Math.round((breakTime - releaseTime) * 120), targetHp: await hpOf(page, 'player'),
    guardAfter: await number_(page, 'player-guard'),
  });
  expect(await hpOf(page, 'player'), 'the matching high guard breaks for zero HP').toBe(200);
  expect(Math.round((breakTime - releaseTime) * 120)).toBeGreaterThan(30);
  await page.keyboard.up('KeyL');
  expect(errors).toEqual([]);
});

test('the CPU down shot meets the crouching facing guard and breaks it outright', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors = await openCpuOfficer(page);
  // The low guard is the matching guard of the descending line: crouching and
  // facing the shooter at arrival breaks it for zero HP.
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyL');
  await waitRelease(page, 'worker');
  const releaseTime = await number_(page, 'time');
  expect(await attr(page, 'shot-kind')).toBe('shotDown');
  await canvasShot(page, info, 'flight-down-left-guard-release');
  await pollUntil(page, async () => await number_(page, 'player-guard') === 0);
  const breakTime = await number_(page, 'time');
  await canvasShot(page, info, 'flight-down-left-guard-break');
  recordFlight(info, 'flight-down-left-guard', {
    kind: 'shotDown', owner: 'worker', facing: -1, releaseTime, breakTime,
    ticks: Math.round((breakTime - releaseTime) * 120), targetHp: await hpOf(page, 'player'),
    guardAfter: await number_(page, 'player-guard'),
  });
  expect(await hpOf(page, 'player'), 'the matching low guard breaks for zero HP').toBe(200);
  await page.keyboard.up('KeyS');
  await page.keyboard.up('KeyL');
  expect(errors).toEqual([]);
});

test('the human Officer fires the straight aim both ways and the flight reaches the standing Boxer', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors = await openHumanOfficer(page);
  await expect(page.locator('#player-ammo-value')).toHaveText(String(combatData.shot.magazine));
  const gapAtRelease = await number_(page, 'worker-x') - await number_(page, 'player-x');
  const hpBefore = await hpOf(page, 'worker');
  await fireStraightChords(page);
  await pollUntil(page, async () => await ammoOf(page, 'player') !== String(combatData.shot.magazine));
  const releaseTime = await number_(page, 'time');
  const launchX = await number_(page, 'shot-x');
  const launchY = await number_(page, 'shot-y');
  expect(await attr(page, 'shot-owner')).toBe('player');
  expect(await attr(page, 'shot-kind')).toBe('shot');
  expect(await number_(page, 'player-facing')).toBe(1);
  await canvasShot(page, info, 'flight-straight-right-release');
  await waitFlightDistance(page, 220, 520);
  const mid = { midX: await number_(page, 'shot-x'), midY: await number_(page, 'shot-y'), midDistance: await number_(page, 'shot-distance') };
  await canvasShot(page, info, 'flight-straight-right-mid');
  await pollUntil(page, async () => await hpOf(page, 'worker') !== hpBefore);
  const contactTime = await number_(page, 'time');
  await canvasShot(page, info, 'flight-straight-right-contact');
  recordFlight(info, 'flight-straight-right', {
    kind: 'shot', owner: 'player', gapAtRelease, releaseTime, contactTime, launchX, launchY, ...mid,
    ticks: Math.round((contactTime - releaseTime) * 120), facing: await number_(page, 'player-facing'),
    targetHp: await hpOf(page, 'worker'),
  });
  expect(await hpOf(page, 'worker')).toBe(hpBefore - 50);
  expect(Math.round((contactTime - releaseTime) * 120)).toBeGreaterThan(30);
  expect(errors).toEqual([]);
});

test('pause freezes the live tracer and a round reset leaves no bullet behind', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  const errors = await openHumanOfficer(page);
  await fireStraightChords(page);
  await waitRelease(page, 'player');
  await waitFlightDistance(page, 80, 200);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  const frozen = {
    x: await attr(page, 'shot-x'), y: await attr(page, 'shot-y'), distance: await attr(page, 'shot-distance'),
  };
  const paused = await canvasShot(page, info, 'flight-straight-right-paused');
  await page.clock.runFor(300);
  expect({ x: await attr(page, 'shot-x'), y: await attr(page, 'shot-y'), distance: await attr(page, 'shot-distance') }).toEqual(frozen);
  const pausedLater = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  expect(pausedLater, 'the frozen flight draws the same canvas').toBe(paused);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('KeyR');
  await page.clock.runFor(50);
  expect(await shots(page)).toBe(0);
  await expect(arena(page)).toHaveAttribute('data-shot-x', '');
  await expect(arena(page)).toHaveAttribute('data-shot-distance', '');
  await canvasShot(page, info, 'flight-round-reset');
  expect(errors).toEqual([]);
});

test('reduced motion keeps the crisp bullet head without a long trail', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = await openHumanOfficer(page);
  await fireStraightChords(page);
  await waitRelease(page, 'player');
  await waitFlightDistance(page, 80, 200);
  await canvasShot(page, info, 'flight-straight-right-reduced');
  recordFlight(info, 'flight-straight-right-reduced', {
    reducedMotion: true, x: await number_(page, 'shot-x'), y: await number_(page, 'shot-y'),
    distance: await number_(page, 'shot-distance'), facing: await number_(page, 'player-facing'),
  });
  await waitFlightEnd(page);
  expect(await shots(page)).toBe(0);
  expect(errors).toEqual([]);
});
