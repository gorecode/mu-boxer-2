import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * File.text() stays pending until the test releases or rejects that exact read.
 * There is no timer: a read is slow while its promise is held, and it completes
 * only in the release()/fail() call. Arrival order is the whole delay boundary.
 */
const PROFILE_LIMIT = 256 * 1024;
const SNAPSHOT_LIMIT = 512 * 1024;

interface Payload { name: string; buffer: Buffer }
interface HeldRead { release(): void; fail(): void }

async function begin(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-30T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await installGate(page);
  await expect(page.locator('#edit-duration')).toHaveValue('80');
}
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
async function pick(page: Page, button: '#edit-import' | '#training-import', file: Payload): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator(button).click();
  await (await chooser).setFiles({ name: file.name, mimeType: 'application/json', buffer: file.buffer });
}
async function choose(page: Page, button: '#edit-import' | '#training-import', file: Payload): Promise<number> {
  const index = await heldCount(page);
  await pick(page, button, file);
  await expect.poll(() => heldCount(page)).toBe(index + 1);
  return index;
}
async function exportText(page: Page, button: '#edit-export' | '#training-export'): Promise<string> {
  const download = page.waitForEvent('download');
  await page.locator(button).click();
  return readFile((await (await download).path())!, 'utf8');
}
function profile(raw: string, windup: number, name: string): Payload {
  const data = JSON.parse(raw) as { moves: { jab: { cels: { duration: number }[] } } };
  data.moves.jab.cels[0].duration = windup;
  return { name, buffer: Buffer.from(JSON.stringify(data)) };
}
function momentWindup(raw: string, windup: number, name: string): Payload {
  const data = JSON.parse(raw) as { profile: { moves: { jab: { cels: { duration: number }[] } } } };
  data.profile.moves.jab.cels[0].duration = windup;
  return { name, buffer: Buffer.from(JSON.stringify(data)) };
}
async function captureMoment(page: Page): Promise<{ raw: string; time: string }> {
  await page.locator('#edit-duration').fill('260');
  await page.locator('#edit-duration').press('Tab');
  await expect(page.locator('#training-status')).toHaveText('Фаза обновлена. Изменения действуют и в бою.');
  await page.locator('#training-speed').selectOption('0.25');
  await page.locator('#training-freeze').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-frozen', 'false');
  await page.clock.runFor(1000);
  await page.locator('#training-freeze').click();
  const time = await page.locator('#arena').getAttribute('data-time');
  const raw = await exportText(page, '#training-export');
  return { raw, time: time ?? '' };
}
async function restart(page: Page): Promise<void> {
  await page.locator('#training-speed').selectOption('1');
  await page.locator('#pause').click();
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
}

test('a slower profile read cannot overwrite a newer profile or its single undo step', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await begin(page);
  const raw = await exportText(page, '#edit-export');
  const slow = profile(raw, .16, 'jab-160.json'), newer = profile(raw, .26, 'jab-260.json');
  const first = await choose(page, '#edit-import', slow);
  const second = await choose(page, '#edit-import', newer);
  await settle(page, second, 'release');
  await expect(page.locator('#edit-duration')).toHaveValue('260');
  await expect(page.locator('#training-status')).toHaveText('Профиль применён.');
  await settle(page, first, 'release');
  await expect(page.locator('#edit-duration')).toHaveValue('260');
  await expect(page.locator('#training-status')).toHaveText('Профиль применён.');
  await page.locator('#edit-undo').click();
  await expect(page.locator('#edit-duration')).toHaveValue('80');
  await expect(page.locator('#training-status')).toHaveText('Правка отменена.');
  await page.locator('#edit-redo').click();
  await expect(page.locator('#edit-duration')).toHaveValue('260');
  await expect(page.locator('#training-status')).toHaveText('Правка повторена.');
  expect(errors).toEqual([]);
});

test('a profile and a training moment supersede each other without mixing fight state', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await begin(page);
  const moves = await exportText(page, '#edit-export');
  const captured = await captureMoment(page);
  expect(captured.time).not.toBe('');
  await restart(page);
  await expect(page.locator('#arena')).not.toHaveAttribute('data-time', captured.time);
  await page.locator('#edit-defaults').click();
  await expect(page.locator('#edit-duration')).toHaveValue('80');
  await page.locator('#training-speed').selectOption('1');
  const liveTime = await page.locator('#arena').getAttribute('data-time');

  const slowMoment = momentWindup(captured.raw, .16, 'moment-160.json');
  const newerProfile = profile(moves, .26, 'jab-260.json');
  const oldMoment = await choose(page, '#training-import', slowMoment);
  const appliedProfile = await choose(page, '#edit-import', newerProfile);
  await settle(page, appliedProfile, 'release');
  await expect(page.locator('#edit-duration')).toHaveValue('260');
  await expect(page.locator('#training-speed')).toHaveValue('1');
  await expect(page.locator('#arena')).toHaveAttribute('data-time', liveTime!);
  await expect(page.locator('#training-status')).toHaveText('Профиль применён.');
  await settle(page, oldMoment, 'release');
  await expect(page.locator('#edit-duration')).toHaveValue('260');
  await expect(page.locator('#training-speed')).toHaveValue('1');
  await expect(page.locator('#arena')).toHaveAttribute('data-time', liveTime!);
  await expect(page.locator('#training-status')).toHaveText('Профиль применён.');

  await page.locator('#edit-defaults').click();
  await expect(page.locator('#edit-duration')).toHaveValue('80');
  await restart(page);
  await page.locator('#training-speed').selectOption('1');
  const slowProfile = profile(moves, .16, 'jab-160.json');
  const newerMoment = { name: 'moment-260.json', buffer: Buffer.from(captured.raw) };
  const oldProfile = await choose(page, '#edit-import', slowProfile);
  const appliedMoment = await choose(page, '#training-import', newerMoment);
  await settle(page, appliedMoment, 'release');
  await expect(page.locator('#edit-duration')).toHaveValue('260');
  await expect(page.locator('#training-speed')).toHaveValue('0.25');
  await expect(page.locator('#arena')).toHaveAttribute('data-time', captured.time);
  await expect(page.locator('#training-status')).toHaveText('Момент восстановлен из файла, профиль приёмов применён. Выполните шаг или пустите бой.');
  await settle(page, oldProfile, 'release');
  await expect(page.locator('#edit-duration')).toHaveValue('260');
  await expect(page.locator('#training-speed')).toHaveValue('0.25');
  await expect(page.locator('#arena')).toHaveAttribute('data-time', captured.time);
  await expect(page.locator('#training-status')).toHaveText('Момент восстановлен из файла, профиль приёмов применён. Выполните шаг или пустите бой.');
  expect(errors).toEqual([]);
});

test('an invalid, unreadable or oversized file retires the older read and leaves the fight unchanged', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await begin(page);
  const raw = await exportText(page, '#edit-export');
  const slow = profile(raw, .16, 'jab-160.json');
  const duration = page.locator('#edit-duration'), status = page.locator('#training-status');

  let older = await choose(page, '#edit-import', slow);
  let newer = await choose(page, '#edit-import', { name: 'broken.json', buffer: Buffer.from('{') });
  await settle(page, newer, 'release');
  await expect(status).toHaveText('Файл не содержит корректный JSON.');
  await expect(duration).toHaveValue('80');
  await settle(page, older, 'release');
  await expect(status).toHaveText('Файл не содержит корректный JSON.');
  await expect(duration).toHaveValue('80');

  older = await choose(page, '#edit-import', slow);
  newer = await choose(page, '#edit-import', profile(raw, .26, 'jab-260.json'));
  await settle(page, newer, 'fail');
  await expect(status).toHaveText('Не удалось прочитать файл.');
  await expect(duration).toHaveValue('80');
  await settle(page, older, 'release');
  await expect(status).toHaveText('Не удалось прочитать файл.');
  await expect(duration).toHaveValue('80');

  older = await choose(page, '#edit-import', slow);
  const held = await heldCount(page);
  await pick(page, '#edit-import', { name: 'huge-profile.json', buffer: Buffer.alloc(PROFILE_LIMIT + 1, 0x20) });
  await expect(status).toHaveText('Файл профиля больше 256 КБ.');
  expect(await heldCount(page)).toBe(held);
  await settle(page, older, 'release');
  await expect(status).toHaveText('Файл профиля больше 256 КБ.');
  await expect(duration).toHaveValue('80');

  older = await choose(page, '#edit-import', slow);
  await pick(page, '#training-import', { name: 'huge-moment.json', buffer: Buffer.alloc(SNAPSHOT_LIMIT + 1, 0x20) });
  await expect(status).toHaveText('Файл момента больше 512 КБ.');
  await settle(page, older, 'release');
  await expect(status).toHaveText('Файл момента больше 512 КБ.');
  await expect(duration).toHaveValue('80');

  const unsupported = Buffer.from(JSON.stringify({
    kind: 'mu-boxer-training-snapshot', version: 99, options: {}, profile: {}, state: {},
  }));
  older = await choose(page, '#edit-import', slow);
  newer = await choose(page, '#training-import', { name: 'moment-v99.json', buffer: unsupported });
  await settle(page, newer, 'release');
  await expect(status).toHaveText('Неподдерживаемая версия снимка: 99.');
  await expect(duration).toHaveValue('80');
  await settle(page, older, 'release');
  await expect(status).toHaveText('Неподдерживаемая версия снимка: 99.');
  await expect(duration).toHaveValue('80');

  const applied = await choose(page, '#edit-import', profile(raw, .26, 'jab-260-ok.json'));
  await settle(page, applied, 'release');
  await expect(duration).toHaveValue('260');
  await expect(status).toHaveText('Профиль применён.');
  expect(errors).toEqual([]);
});

test('an edit, undo, saved moment or dialog cancel decides whether the pending read may apply', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await begin(page);
  const raw = await exportText(page, '#edit-export');
  const slow = profile(raw, .16, 'jab-160.json');
  const duration = page.locator('#edit-duration'), status = page.locator('#training-status');

  let pending = await choose(page, '#edit-import', slow);
  await duration.fill('200'); await duration.press('Tab');
  await expect(duration).toHaveValue('200');
  await expect(status).toHaveText('Фаза обновлена. Изменения действуют и в бою.');
  await settle(page, pending, 'release');
  await expect(duration).toHaveValue('200');
  await expect(status).toHaveText('Фаза обновлена. Изменения действуют и в бою.');

  pending = await choose(page, '#edit-import', slow);
  await page.locator('#edit-undo').click();
  await expect(duration).toHaveValue('80');
  await expect(status).toHaveText('Правка отменена.');
  await settle(page, pending, 'release');
  await expect(duration).toHaveValue('80');
  await expect(status).toHaveText('Правка отменена.');
  await expect(page.locator('#edit-redo')).toBeEnabled();
  await page.locator('#edit-redo').click();
  await expect(duration).toHaveValue('200');

  await page.locator('#training-save').click();
  await expect(status).toHaveText('Момент сохранён.');
  await page.locator('#edit-defaults').click();
  await expect(duration).toHaveValue('80');
  pending = await choose(page, '#edit-import', slow);
  await page.locator('#training-load').click();
  await expect(duration).toHaveValue('200');
  await expect(status).toHaveText('Момент восстановлен. Выполните шаг или пустите бой.');
  await settle(page, pending, 'release');
  await expect(duration).toHaveValue('200');
  await expect(status).toHaveText('Момент восстановлен. Выполните шаг или пустите бой.');

  await page.locator('#edit-defaults').click();
  await expect(duration).toHaveValue('80');
  pending = await choose(page, '#edit-import', slow);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#edit-import').click();
  await (await chooser).setFiles([]);
  expect(await heldCount(page)).toBe(pending + 1);
  await settle(page, pending, 'release');
  await expect(duration).toHaveValue('160');
  await expect(status).toHaveText('Профиль применён.');

  pending = await choose(page, '#edit-import', profile(raw, .26, 'jab-260.json'));
  await page.locator('#edit-defaults').click();
  await expect(duration).toHaveValue('80');
  await expect(status).toHaveText('Исходные фазы восстановлены.');
  await settle(page, pending, 'release');
  await expect(duration).toHaveValue('80');
  await expect(status).toHaveText('Исходные фазы восстановлены.');
  expect(errors).toEqual([]);
});

test('restart and turning training off drop a read that finishes on the next fight', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await begin(page);
  const raw = await exportText(page, '#edit-export');
  const slow = profile(raw, .16, 'jab-160.json');
  const duration = page.locator('#edit-duration'), status = page.locator('#training-status');
  await duration.fill('200'); await duration.press('Tab');
  await expect(duration).toHaveValue('200');

  let pending = await choose(page, '#edit-import', slow);
  await restart(page);
  await expect(duration).toHaveValue('200');
  await settle(page, pending, 'release');
  await expect(duration).toHaveValue('200');
  await expect(status).toHaveText('Фаза обновлена. Изменения действуют и в бою.');

  pending = await choose(page, '#edit-import', slow);
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).uncheck();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'false');
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await settle(page, pending, 'release');
  await expect(duration).toHaveValue('200');
  await expect(status).toHaveText('Фаза обновлена. Изменения действуют и в бою.');
  expect(errors).toEqual([]);
});

test('closing the host ignores a read that finishes after dispose', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-30T10:00:00Z') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(harness.devUrl('/tests/fixtures/fight-host.html?page=1'));
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', /countdown|fighting/, { timeout: 20_000 });
  await page.clock.pauseAt(new Date('2026-11-30T11:00:00Z'));
  await page.locator('#training-mode').check();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await installGate(page);
  const slow = profile(await exportText(page, '#edit-export'), .16, 'jab-160.json');
  const pending = await choose(page, '#edit-import', slow);
  await page.locator('#host-close').click();
  await settle(page, pending, 'release');
  await page.locator('#host-mount').click();
  await expect(page.locator('#edit-duration')).toHaveValue('80');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await page.clock.runFor(1800);
  await page.locator('#training-mode').check();
  await page.clock.runFor(1800);
  await expect(page.locator('#edit-duration')).toHaveValue('80');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});
