import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { hud as hudEn } from '../src/i18n/resources.en.ts';
import { hud as hudRu } from '../src/i18n/resources.ts';

test.setTimeout(60_000);

async function begin(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./fight.html?renderScale=0.25');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-30T10:00:00Z'));
  await page.locator('#training-mode').check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
}

test('worker tell follows the edited profile through restart, import, undo and moment restore', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await begin(page);
  const arena = page.locator('#arena');
  const hp = async () => ({
    player: await page.locator('#player-hp').innerText(),
    worker: await page.locator('#worker-hp').innerText(),
  });
  const actionTime = async () => Number(await arena.getAttribute('data-worker-action-time'));
  const vitals = await hp();

  await page.locator('#edit-attack').selectOption('poke');
  await page.locator('#edit-phase').selectOption('0');
  const duration = page.locator('#edit-duration');
  await duration.fill('1000');
  await duration.press('Tab');
  await expect(duration).toHaveValue('1000');
  await page.locator('#edit-phase').selectOption('1');

  await expect(arena).toHaveAttribute('data-worker-action', 'poke');
  await expect(arena).toHaveAttribute('data-worker-cel', 'active');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);
  await expect(page.locator('#worker-tell')).toHaveText(hudRu.hints.poke);
  await expect(page.locator('#training-stats')).toContainText('контакт');
  expect(await actionTime()).toBeCloseTo(1 + 1 / 120, 4);
  expect(await hp()).toEqual(vitals);
  await expect(arena).toHaveAttribute('data-worker-contacts', '');

  await page.locator('#edit-phase').selectOption('2');
  await expect(arena).toHaveAttribute('data-worker-cel', 'settle');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.recover);
  await page.locator('#edit-phase').selectOption('3');
  await expect(arena).toHaveAttribute('data-worker-cel', 'recovery');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.recover);
  await page.locator('#edit-phase').selectOption('1');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);
  expect(await actionTime()).toBeCloseTo(1 + 1 / 120, 4);

  await page.locator('#pause').click();
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#edit-phase').selectOption('0');
  await expect(duration).toHaveValue('1000');
  await page.locator('#edit-phase').selectOption('1');
  await expect(arena).toHaveAttribute('data-worker-cel', 'active');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);
  expect(await actionTime()).toBeCloseTo(1 + 1 / 120, 4);
  const savedVitals = await hp();
  await page.locator('#training-save').click();

  const frozen = await actionTime();
  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#fight-hint')).toHaveText(hudEn.hints.poke);
  await expect(page.locator('#worker-tell')).toHaveText(hudEn.hints.poke);
  await expect(arena).toHaveAttribute('data-worker-cel', 'active');
  expect(await actionTime()).toBe(frozen);
  await page.locator('#fight-lang-ru').click();
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);

  const downloadPromise = page.waitForEvent('download');
  await page.locator('#edit-export').click();
  const exported = await readFile((await (await downloadPromise).path())!, 'utf8');
  expect(JSON.parse(exported).moves.poke.cels[0].duration).toBe(1);

  await page.locator('#edit-defaults').click();
  await page.locator('#edit-phase').selectOption('0');
  await expect(duration).toHaveValue('220');
  await page.locator('#edit-phase').selectOption('1');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);
  expect(await actionTime()).toBeCloseTo(0.22 + 1 / 120, 4);

  const chooser = page.waitForEvent('filechooser');
  await page.locator('#edit-import').click();
  await (await chooser).setFiles({ name: 'mu-boxer-moves.json', mimeType: 'application/json', buffer: Buffer.from(exported) });
  await expect(page.locator('#training-status')).toHaveText('Профиль применён.');
  await expect(arena).toHaveAttribute('data-worker-cel', 'active');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);
  expect(await actionTime()).toBeCloseTo(1 + 1 / 120, 4);
  await page.locator('#edit-phase').selectOption('0');
  await expect(duration).toHaveValue('1000');

  await page.locator('#edit-undo').click();
  await expect(page.locator('#training-status')).toHaveText('Правка отменена.');
  await expect(duration).toHaveValue('220');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);
  await page.locator('#edit-redo').click();
  await expect(page.locator('#training-status')).toHaveText('Правка повторена.');
  await expect(duration).toHaveValue('1000');
  await page.locator('#edit-phase').selectOption('1');
  await expect(arena).toHaveAttribute('data-worker-cel', 'active');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);
  expect(await actionTime()).toBeCloseTo(1 + 1 / 120, 4);

  await page.locator('#edit-defaults').click();
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);
  expect(await actionTime()).toBeCloseTo(0.22 + 1 / 120, 4);
  await page.locator('#training-load').click();
  await expect(page.locator('#training-status')).toHaveText('Момент восстановлен. Выполните шаг или пустите бой.');
  await expect(arena).toHaveAttribute('data-worker-action', 'poke');
  await expect(arena).toHaveAttribute('data-worker-cel', 'active');
  await expect(page.locator('#fight-hint')).toHaveText(hudRu.hints.poke);
  await expect(page.locator('#worker-tell')).toHaveText(hudRu.hints.poke);
  expect(await actionTime()).toBeCloseTo(1 + 1 / 120, 4);
  await page.locator('#edit-phase').selectOption('0');
  await expect(duration).toHaveValue('1000');
  expect(await hp()).toEqual(savedVitals);
  expect(errors).toEqual([]);
});
