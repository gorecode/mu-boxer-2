import { expect, test, type Page } from '@playwright/test';
import { localReplayFixture, officerReplayFixture } from './replay-fixture.ts';

/**
 * File.text() stays pending until the test releases or rejects that exact read.
 * Arrival order is the delay: a newer selection must win even when an older read
 * finishes last, fails, or lands after the Replay session has been retired.
 */
test.setTimeout(60_000);

interface Payload { name: string; mimeType: string; buffer: Buffer }
interface HeldRead { release(): void; fail(): void }
interface DisposeCounts { disposed: number; duplicate: number }

const WORKER = 'РАБОЧИЙ';
const OFFICER = 'УЧАСТКОВЫЙ';

async function installGate(page: Page): Promise<void> {
  await page.evaluate(() => {
    const original = File.prototype.text;
    const held: HeldRead[] = [];
    (window as unknown as { __heldFileReads: HeldRead[] }).__heldFileReads = held;
    File.prototype.text = function (this: File) {
      const pending = original.call(this);
      let release!: () => void;
      let fail!: () => void;
      const gated = new Promise<string>((resolve, reject) => {
        release = () => { void pending.then(resolve, reject); };
        fail = () => { reject(new DOMException('The test rejected this read.', 'NotReadableError')); };
      });
      held.push({ release, fail });
      return gated;
    };
  });
}

function heldCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __heldFileReads?: unknown[] }).__heldFileReads?.length ?? 0);
}

async function settle(page: Page, index: number, mode: 'release' | 'fail'): Promise<void> {
  await page.evaluate(({ index, mode }) => {
    (window as unknown as { __heldFileReads: HeldRead[] }).__heldFileReads[index][mode]();
  }, { index, mode });
}

async function choose(page: Page, file: Payload): Promise<number> {
  const index = await heldCount(page);
  await page.locator('#replay-file').setInputFiles(file);
  await expect.poll(() => heldCount(page)).toBe(index + 1);
  return index;
}

async function counts(page: Page): Promise<DisposeCounts> {
  return page.locator('#replay-page').evaluate(node => ({
    disposed: Number((node as HTMLElement).dataset.disposedRunners ?? 0),
    duplicate: Number((node as HTMLElement).dataset.duplicateDispose ?? 0),
  }));
}

async function open(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto('./replay.html');
  await page.clock.pauseAt(new Date('2026-11-30T10:00:00Z'));
  await expect(page.locator('#replay-file')).toBeEnabled();
  await installGate(page);
}

const seat = (page: Page, slot: 'p1' | 'p2') => page.locator(`#replay-hud [data-seat="${slot}"] strong`);

test('a slower replay read cannot replace a newer recording or its seek position', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  const older = await choose(page, officerReplayFixture());
  const newer = await choose(page, localReplayFixture());
  await settle(page, newer, 'release');
  const status = page.locator('#replay-status');
  const arena = page.locator('#replay-arena');
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(seat(page, 'p2')).toHaveText(WORKER);
  await expect(arena).toHaveAttribute('data-step', '0');
  expect(await counts(page), 'the first adopted runner had nothing to replace').toEqual({ disposed: 0, duplicate: 0 });

  await page.locator('#replay-seek-step').fill('100');
  await page.locator('#replay-seek-step').press('Enter');
  await expect(arena).toHaveAttribute('data-step', '100');
  const atSeek = await counts(page);
  expect(atSeek.duplicate).toBe(0);
  expect(atSeek.disposed).toBe(1);

  await settle(page, older, 'release');
  await expect(arena).toHaveAttribute('data-step', '100');
  await expect(seat(page, 'p2')).toHaveText(WORKER);
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-seek')).toHaveValue('100');
  await expect(page.locator('#replay-seek-step')).toHaveValue('100');
  expect(await counts(page), 'the stale read neither adopts nor disposes the visible runner').toEqual(atSeek);

  await page.locator('#replay-play').click();
  await expect(arena).toHaveAttribute('data-playing', 'true');
  await page.clock.runFor(100);
  expect(Number(await arena.getAttribute('data-step'))).toBeGreaterThan(100);
  expect(errors).toEqual([]);
});

test('a delayed read error cannot overwrite a newer recording', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  const older = await choose(page, officerReplayFixture());
  const newer = await choose(page, localReplayFixture());
  await settle(page, newer, 'release');
  await page.locator('#replay-seek-step').fill('100');
  await page.locator('#replay-seek-step').press('Enter');
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-step', '100');
  const before = await counts(page);

  await settle(page, older, 'fail');
  const status = page.locator('#replay-status');
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(status).not.toContainText('Не удалось прочитать файл.');
  await expect(seat(page, 'p2')).toHaveText(WORKER);
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-step', '100');
  await expect(page.locator('#replay-play')).toBeEnabled();
  expect(await counts(page)).toEqual(before);
  expect(errors).toEqual([]);
});

test('an invalid newer file keeps the accepted recording and a late older read stays superseded', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  const accepted = await choose(page, localReplayFixture());
  await settle(page, accepted, 'release');
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await page.locator('#replay-seek-step').fill('100');
  await page.locator('#replay-seek-step').press('Enter');
  const arena = page.locator('#replay-arena');
  await expect(arena).toHaveAttribute('data-step', '100');
  const before = await counts(page);

  const forged = JSON.parse(localReplayFixture().buffer.toString('utf8'));
  forged.config.match.p2 = 'bandit';
  const invalidFile: Payload = { name: 'unknown-fighter.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(forged)) };
  const older = await choose(page, officerReplayFixture());
  const invalid = await choose(page, invalidFile);
  await settle(page, invalid, 'release');
  const status = page.locator('#replay-status');
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(status).toContainText('незарегистрированного бойца');
  await expect(seat(page, 'p2')).toHaveText(WORKER);
  await expect(arena).toHaveAttribute('data-step', '100');
  await expect(page.locator('#replay-play')).toBeEnabled();
  await expect(page.locator('#replay-check')).toBeEnabled();
  await expect(page.locator('#replay-restart')).toBeEnabled();
  expect(await counts(page), 'a refused file does not dispose the accepted runner').toEqual(before);

  await settle(page, older, 'release');
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(status).toContainText('незарегистрированного бойца');
  await expect(seat(page, 'p2')).toHaveText(WORKER);
  await expect(arena).toHaveAttribute('data-step', '100');
  await expect(page.locator('#replay-seek')).toHaveValue('100');
  expect(await counts(page)).toEqual({ ...before, duplicate: 0 });
  expect(errors).toEqual([]);
});

test('a replacement disposes the previous runner once', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  const first = await choose(page, localReplayFixture());
  await settle(page, first, 'release');
  await expect(seat(page, 'p2')).toHaveText(WORKER);
  expect(await counts(page)).toEqual({ disposed: 0, duplicate: 0 });

  const second = await choose(page, officerReplayFixture());
  await settle(page, second, 'release');
  await expect(seat(page, 'p2')).toHaveText(OFFICER);
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-step', '0');
  expect(await counts(page)).toEqual({ disposed: 1, duplicate: 0 });
  expect(errors).toEqual([]);
});

test('leaving during a read and returning keeps the accepted recording usable', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  const accepted = await choose(page, localReplayFixture());
  await settle(page, accepted, 'release');
  await page.locator('#replay-seek-step').fill('100');
  await page.locator('#replay-seek-step').press('Enter');
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-step', '100');
  const before = await counts(page);
  const pending = await choose(page, officerReplayFixture());

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  const retired = await counts(page);
  expect(retired).toEqual({ disposed: before.disposed + 1, duplicate: 0 });
  await settle(page, pending, 'release');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));

  const arena = page.locator('#replay-arena');
  const status = page.locator('#replay-status');
  await expect(arena).toHaveAttribute('data-step', '100');
  await expect(seat(page, 'p2')).toHaveText(WORKER);
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(status).not.toContainText('Читаем файл боя.');
  await expect(page.locator('#replay-file')).toBeEnabled();
  await expect(page.locator('#replay-play')).toBeEnabled();
  expect(await counts(page)).toEqual(retired);

  await page.locator('#replay-play').click();
  await expect(arena).toHaveAttribute('data-playing', 'true');
  await page.clock.runFor(100);
  expect(Number(await arena.getAttribute('data-step'))).toBeGreaterThan(100);

  const replacement = await choose(page, officerReplayFixture());
  await settle(page, replacement, 'release');
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(seat(page, 'p2')).toHaveText(OFFICER);
  await expect(arena).toHaveAttribute('data-step', '0');
  expect((await counts(page)).duplicate).toBe(0);
  expect(errors).toEqual([]);
});

test('leaving the page during a read returns to a usable Replay picker', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const original = File.prototype.text;
    const held: HeldRead[] = [];
    (window as unknown as { __heldFileReads: HeldRead[] }).__heldFileReads = held;
    File.prototype.text = function (this: File) {
      const pending = original.call(this);
      let release!: () => void;
      let fail!: () => void;
      const gated = new Promise<string>((resolve, reject) => {
        release = () => { void pending.then(resolve, reject); };
        fail = () => { reject(new DOMException('The test rejected this read.', 'NotReadableError')); };
      });
      held.push({ release, fail });
      return gated;
    };
  });
  await page.goto('./replay.html');
  await expect(page.locator('#replay-file')).toBeEnabled();
  const pending = await choose(page, officerReplayFixture());
  expect(pending).toBe(0);
  await page.locator('header.masthead a.wordmark').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.goBack();
  await expect(page.locator('#replay-file')).toBeEnabled();
  await page.evaluate(() => {
    const held = (window as unknown as { __heldFileReads?: HeldRead[] }).__heldFileReads ?? [];
    for (const item of held) item.release();
  });
  await expect(page.locator('#replay-hud')).toBeHidden();
  await expect(page.locator('#replay-status')).not.toHaveAttribute('data-state', 'match');

  const next = await choose(page, localReplayFixture());
  await settle(page, next, 'release');
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(seat(page, 'p2')).toHaveText(WORKER);
  await expect(page.locator('#replay-play')).toBeEnabled();
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-ready', 'true');
  expect((await counts(page)).duplicate).toBe(0);
  expect(errors).toEqual([]);
});

test('file validation and arena art finish in either order', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let releaseArt!: () => void;
  const artGate = new Promise<void>(resolve => { releaseArt = resolve; });
  await page.route('**/art/fight/**', async route => {
    await artGate;
    await route.continue();
  });
  await page.goto('./replay.html');
  const file = page.locator('#replay-file');
  const status = page.locator('#replay-status');
  const play = page.locator('#replay-play');
  const arena = page.locator('#replay-arena');
  await expect(file).toBeEnabled();
  await installGate(page);

  const reading = await choose(page, officerReplayFixture());
  await settle(page, reading, 'release');
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(status).toContainText('СОВПАЛО');
  await expect(page.locator('#replay-check')).toBeEnabled();
  await expect(play, 'playback waits for the arena art').toBeDisabled();
  await expect(arena).toHaveAttribute('data-ready', 'false');
  await expect(file).toBeEnabled();

  releaseArt();
  await expect(play).toBeEnabled();
  await expect(arena).toHaveAttribute('data-ready', 'true');
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(seat(page, 'p2')).toHaveText(OFFICER);

  let releaseArtAgain!: () => void;
  const artGateAgain = new Promise<void>(resolve => { releaseArtAgain = resolve; });
  await page.unroute('**/art/fight/**');
  await page.route('**/art/fight/**', async route => {
    await artGateAgain;
    await route.continue();
  });
  await page.goto('./replay.html');
  await expect(file).toBeEnabled();
  await expect(play).toBeDisabled();
  await installGate(page);
  releaseArtAgain();
  await expect(arena).toHaveAttribute('data-ready', 'true');
  await expect(status).toHaveAttribute('data-state', 'idle');
  await expect(play).toBeDisabled();
  await expect(file).toBeEnabled();

  const later = await choose(page, localReplayFixture());
  await expect(play).toBeDisabled();
  await settle(page, later, 'release');
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(play).toBeEnabled();
  await expect(arena).toHaveAttribute('data-ready', 'true');
  await expect(seat(page, 'p2')).toHaveText(WORKER);
  expect(errors).toEqual([]);
});
