import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

async function begin(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./fight.html'); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'true');
}
async function pick(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#edit-import').click();
  await (await chooser).setFiles(path);
}

test('move profile import, undo/redo, invalid file and drag each keep one honest transaction', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page); const arena = page.locator('#arena');
  await page.locator('#edit-phase').selectOption('1');
  await expect(arena).toHaveAttribute('data-player-cel', 'active'); await expect(page.locator('#edit-undo')).toBeDisabled();
  await page.locator('#edit-pose').fill('7'); await page.locator('#edit-pose').press('Tab');
  await page.locator('#edit-duration').fill('200'); await page.locator('#edit-duration').press('Tab');
  await expect(arena).toHaveAttribute('data-frozen', 'true'); await expect(page.locator('#edit-undo')).toBeEnabled();

  const downloadPromise = page.waitForEvent('download'); await page.locator('#edit-export').click();
  const download = await downloadPromise, exportedPath = (await download.path())!;
  const text = await readFile(exportedPath, 'utf8'), exported = JSON.parse(text);
  expect(exported.kind).toBe('mu-boxer-moves'); expect(exported.version).toBe(2);
  expect(exported.moves.jab.cels[1].duration).toBe(.2); expect(exported.moves.jab.cels[1].pose).toBe(7);
  expect(exported.moves.jab.cels[1].hit[0].right).toBe(273);

  await page.locator('#edit-defaults').click(); await expect(page.locator('#edit-duration')).toHaveValue('80');
  await pick(page, exportedPath);
  await expect(page.locator('#training-status')).toHaveText('Профиль применён.');
  await expect(page.locator('#edit-duration')).toHaveValue('200'); await expect(page.locator('#edit-pose')).toHaveValue('7');
  await page.locator('#edit-undo').click();
  await expect(page.locator('#training-status')).toHaveText('Правка отменена.');
  await expect(page.locator('#edit-duration')).toHaveValue('80'); await expect(page.locator('#edit-redo')).toBeEnabled();
  await page.locator('#edit-redo').click();
  await expect(page.locator('#training-status')).toHaveText('Правка повторена.');
  await expect(page.locator('#edit-duration')).toHaveValue('200');

  const invalidPath = info.outputPath('invalid-move-profile.json'), invalid = JSON.parse(text);
  invalid.moves.jab.cels[0].duration = .15;
  const kinds = Object.keys(invalid.moves), lastKind = kinds[kinds.length - 1];
  invalid.moves[lastKind].cels[invalid.moves[lastKind].cels.length - 1].duration = 0;
  await writeFile(invalidPath, JSON.stringify(invalid));
  await pick(page, invalidPath);
  await expect(page.locator('#training-status')).toContainText('недопустимая длительность');
  await expect(page.locator('#edit-duration')).toHaveValue('200');
  const shotPath = info.outputPath('invalid-shot-profile.json'), shotEdited = JSON.parse(text);
  shotEdited.moves.shot.cels[0].pose = 10; shotEdited.moves.shot.cels[0].duration = .4;
  await writeFile(shotPath, JSON.stringify(shotEdited));
  await pick(page, shotPath);
  await expect(page.locator('#training-status')).toContainText('выстрел Участкового');
  await expect(page.locator('#training-status')).toContainText('190 мс');
  await expect(page.locator('#edit-duration')).toHaveValue('200');
  await page.locator('#edit-undo').click(); await expect(page.locator('#edit-duration')).toHaveValue('80');
  await page.locator('#edit-redo').click(); await expect(page.locator('#edit-duration')).toHaveValue('200');

  await expect(page.locator('#edit-right')).toHaveValue('273'); await arena.scrollIntoViewIfNeeded();
  const r = (await arena.boundingBox())!, width = Math.min(r.width, r.height * 16/9), height = width * 9/16;
  const x = r.x + (r.width - width)/2 + 703 * width/1600, y = r.y + (r.height - height)/2 + 355 * height/900;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 68 * width/1600, y, { steps: 4 }); await page.mouse.up();
  await expect(page.locator('#edit-right')).toHaveValue('205');
  await page.locator('#edit-undo').click(); await expect(page.locator('#edit-right')).toHaveValue('273');
  await page.locator('#edit-redo').click(); await expect(page.locator('#edit-right')).toHaveValue('205');

  await page.locator('#training-freeze').click(); await arena.focus();
  await page.keyboard.press('j'); await page.keyboard.press('j'); await page.clock.runFor(30);
  await expect(arena).toHaveAttribute('data-frozen', 'false');
  await page.locator('#edit-undo').click();
  await expect(arena).toHaveAttribute('data-frozen', 'true'); await expect(arena).toHaveAttribute('data-buffered', '');
  const time = await arena.getAttribute('data-player-action-time'); await page.clock.runFor(500);
  expect(await arena.getAttribute('data-player-action-time')).toBe(time);
  await expect(page.locator('#edit-right')).toHaveValue('273');
  await page.locator('#training-panel').screenshot({ path: info.outputPath('move-editor-import.png') });
  expect(errors).toEqual([]);
});
