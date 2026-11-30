import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

// The contract is the model state and the JSON file, not pixels.
const REDUCED = '?renderScale=0.25';
test.setTimeout(60_000);

async function loadFight(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-30T10:00:00Z'));
}
async function begin(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
}
async function recordedFight(page: Page): Promise<string> {
  await begin(page);
  await page.locator('#arena').focus();
  await page.keyboard.down('d'); await page.clock.runFor(650); await page.keyboard.up('d');
  await page.keyboard.press('j'); await page.clock.runFor(140);
  await page.keyboard.down('l'); await page.clock.runFor(500); await page.keyboard.up('l');
  await page.clock.runFor(300);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#fight-export').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^mu-boxer-fight-street-[\d.]+s\.json$/);
  return (await download.path())!;
}

test('a paused ordinary fight exports a valid recording and the DEV page replays it identically', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await loadFight(page);
  await expect(page.locator('#fight-export')).toBeHidden();
  const path = await recordedFight(page);
  await expect(page.locator('#fight-export-status')).toHaveText('Файл боя сохранён.');

  const data = JSON.parse(await readFile(path, 'utf8'));
  expect(data.kind).toBe('mu-boxer-fight-replay');
  expect(data.version).toBe(1);
  expect(typeof data.build).toBe('string');
  expect(data.step).toBeCloseTo(1 / 120, 12);
  expect(data.steps).toBeGreaterThan(0);
  expect(data.transitions).toEqual([{ step: 0, type: 'start' }, { step: data.steps, type: 'pause' }]);
  expect(data.final.phase).toBe('paused');
  expect(data.profile.kind).toBe('mu-boxer-moves');
  expect(data.inputs.length).toBeGreaterThan(0);
  expect(data.commands.some((command: { actor: string; kind: string }) => command.actor === 'player' && command.kind === 'jab')).toBe(true);
  expect(data.contacts.length).toBeGreaterThan(0);

  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(path);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-status')).toContainText('СОВПАЛО');
  await expect(page.locator('#replay-details')).toBeEmpty();
  await expect(page.locator('#replay-summary')).toContainText(`шагов ${data.steps}`);
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-total', String(data.steps));
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-ready', 'true');
  await page.locator('#replay-play').click();
  await page.clock.runFor(300);
  const step = Number(await page.locator('#replay-arena').getAttribute('data-step'));
  expect(step).toBeGreaterThan(0);
  await page.locator('#replay-play').click();
  await expect(page.locator('#replay-play')).toHaveText('ИГРАТЬ');
  expect(errors).toEqual([]);
});

test('a tampered checkpoint is reported as a mismatch, not as a successful replay', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await loadFight(page);
  const path = await recordedFight(page);
  const data = JSON.parse(await readFile(path, 'utf8'));
  data.final.player.x += 10;
  const tampered = info.outputPath('tampered-fight.json');
  await writeFile(tampered, JSON.stringify(data));

  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(tampered);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'mismatch');
  await expect(page.locator('#replay-status')).toContainText('РАСХОЖДЕНИЯ');
  await expect(page.locator('#replay-details')).toContainText('final.player.x');
  expect(errors).toEqual([]);
});

test('the embedded fight exports its recording from the same pause card', async ({ page }, info) => {
  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto(harness.devUrl('/tests/fixtures/fight-host.html'));
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', /countdown|fighting/);
  await page.clock.pauseAt(new Date('2026-11-30T10:00:00Z'));
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#fight-export')).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#fight-export').click();
  const path = (await (await downloadPromise).path())!;
  const data = JSON.parse(await readFile(path, 'utf8'));
  expect(data.steps).toBeGreaterThan(0);
  expect(data.final.phase).toBe('paused');
  expect(data.config).toEqual({ difficulty: 'street', training: false, dummy: 'idle' });
  await writeFile(info.outputPath('embedded-fight.json'), JSON.stringify(data));
});

test('an incompatible build is refused before a session is created', async ({ page }, info) => {
  await loadFight(page);
  const path = await recordedFight(page);
  const data = JSON.parse(await readFile(path, 'utf8'));
  data.build = '0000000000000000000000000000000000000000';
  const otherBuild = info.outputPath('other-build-fight.json');
  await writeFile(otherBuild, JSON.stringify(data));

  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(otherBuild);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#replay-status')).toContainText('записан на сборке');
  await expect(page.locator('#replay-play')).toBeDisabled();
});
