import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { localReplayFixture, officerReplayFixture } from './replay-fixture.ts';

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

test('the paused ordinary fight has no export action and keeps its remaining controls', async ({ page }) => {
  const errors: string[] = [];
  const downloads: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('download', download => downloads.push(download.suggestedFilename()));
  await loadFight(page);
  await begin(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');

  await expect(page.locator('#fight-export')).toHaveCount(0);
  await expect(page.locator('#fight-export-status')).toHaveCount(0);
  await expect(page.locator('[download]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /СКАЧАТЬ БОЙ|DOWNLOAD FIGHT/ })).toHaveCount(0);
  for (const action of ['#resume', '#pause-guide', '#pause-restart']) {
    await expect(page.locator(action)).toBeVisible();
  }
  await expect(page.locator('#resume')).toBeFocused();

  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#pause-card')).toContainText('RESUME');
  await expect(page.locator('#pause-card')).not.toContainText('DOWNLOAD FIGHT');
  await page.locator('#fight-lang-ru').click();

  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#guide-card')).toBeHidden();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-restart').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown');

  expect(downloads, 'no action starts a file download').toEqual([]);
  expect(errors).toEqual([]);
});

test('the embedded fight pause has no export action and resumes', async ({ page }) => {
  const errors: string[] = [];
  const downloads: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('download', download => downloads.push(download.suggestedFilename()));
  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto(harness.devUrl('/tests/fixtures/fight-host.html'));
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', /countdown|fighting/);
  await page.clock.pauseAt(new Date('2026-11-30T10:00:00Z'));
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#fight-export')).toHaveCount(0);
  await expect(page.locator('#pause-card')).not.toContainText('СКАЧАТЬ БОЙ');
  await expect(page.locator('#resume')).toBeVisible();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  expect(downloads, 'the embedded pause has no export action').toEqual([]);
  expect(errors).toEqual([]);
});

test('the DEV replay page imports a valid technical recording and replays it identically', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = localReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));
  expect(data.kind).toBe('mu-boxer-fight-replay');
  expect(data.version).toBe(1);
  expect(data.step).toBeCloseTo(1 / 120, 12);
  expect(data.steps).toBeGreaterThan(0);
  expect(data.transitions).toEqual([{ step: 0, type: 'start' }, { step: data.steps, type: 'pause' }]);
  expect(data.final.phase).toBe('paused');
  expect(data.profile.kind).toBe('mu-boxer-moves');
  expect(data.inputs.length).toBeGreaterThan(0);
  expect(data.commands.some((command: { actor: string; kind: string }) => command.actor === 'player' && command.kind === 'jab')).toBe(true);
  expect(data.contacts.length).toBeGreaterThan(0);

  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto('./replay.html');
  await expect(page.locator('.lead h1')).toHaveText('Повтор боя');
  await expect(page.locator('.notes')).toHaveCount(0);
  await expect(page.locator('.lead > p:last-child')).toHaveCount(0);
  await expect(page.locator('#replay-file')).toBeVisible();
  await page.locator('#replay-file').setInputFiles(fixture);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-status')).toContainText('СОВПАЛО');
  await expect(page.locator('#replay-details')).toBeEmpty();
  await expect(page.locator('#replay-summary')).toContainText(`шагов ${data.steps}`);
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-total', String(data.steps));
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-ready', 'true');

  // The read-only vitals strip labels the recorded legacy seats and shows their ceilings.
  const hud = page.locator('#replay-hud');
  await expect(hud).toBeVisible();
  await expect(page.locator('#replay-arena')).toBeVisible();
  const frame = await page.locator('.frame').boundingBox();
  const hudBox = await hud.boundingBox();
  expect(frame && hudBox).toBeTruthy();
  expect(hudBox!.x).toBeGreaterThanOrEqual(frame!.x);
  expect(hudBox!.y).toBeGreaterThanOrEqual(frame!.y);
  expect(hudBox!.x + hudBox!.width).toBeLessThanOrEqual(frame!.x + frame!.width + 1);
  await expect(hud.locator('[data-seat="p1"] .seat-mark')).toHaveText('P1');
  await expect(hud.locator('[data-seat="p1"] strong')).toHaveText('БОКСЁР');
  await expect(hud.locator('[data-seat="p1"] .seat-hp')).toHaveText('200 / 200');
  await expect(hud.locator('[data-seat="p2"] .seat-mark')).toHaveText('P2');
  await expect(hud.locator('[data-seat="p2"] strong')).toHaveText('РАБОЧИЙ');
  await expect(hud.locator('[data-seat="p2"] .seat-hp')).toHaveText('240 / 240');

  await page.locator('#replay-play').click();
  await page.clock.runFor(300);
  const step = Number(await page.locator('#replay-arena').getAttribute('data-step'));
  expect(step).toBeGreaterThan(0);
  await page.locator('#replay-play').click();
  await expect(page.locator('#replay-play')).toHaveText('ИГРАТЬ');

  // Full playback ends on the recorded checkpoint; both bars agree with the runner state.
  await page.locator('#replay-play').click();
  await page.clock.runFor(6000);
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-done', 'true');
  await expect(hud.locator('[data-seat="p1"] .seat-hp')).toHaveText(`${data.final.player.hp} / ${data.final.player.maxHp}`);
  await expect(hud.locator('[data-seat="p2"] .seat-hp')).toHaveText(`${data.final.worker.hp} / ${data.final.worker.maxHp}`);
  await expect(hud.locator('[data-seat="p1"] [role="progressbar"]')).toHaveAttribute('aria-valuenow', String(data.final.player.hp));
  await expect(hud.locator('[data-seat="p2"] [role="progressbar"]')).toHaveAttribute('aria-valuemax', String(data.final.worker.maxHp));

  // A reset rebuilds the runner at step zero and restores both ceilings.
  await page.locator('#replay-restart').click();
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-step', '0');
  await expect(hud.locator('[data-seat="p1"] .seat-hp')).toHaveText('200 / 200');
  await expect(hud.locator('[data-seat="p2"] .seat-hp')).toHaveText('240 / 240');
  expect(errors).toEqual([]);
});

test('a tampered checkpoint is reported as a mismatch, not as a successful replay', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = localReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));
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

test('an incompatible build is refused before a session is created', async ({ page }, info) => {
  const fixture = localReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));
  data.build = '0000000000000000000000000000000000000000';
  const otherBuild = info.outputPath('other-build-fight.json');
  await writeFile(otherBuild, JSON.stringify(data));

  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(otherBuild);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#replay-status')).toContainText('записан на сборке');
  await expect(page.locator('#replay-play')).toBeDisabled();
  await expect(page.locator('#replay-hud')).toBeHidden();
});

test('the replay importer opens an Officer recording: identity, playback, seek and the same final state (#516)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = officerReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));
  expect(data.config.match).toEqual({ p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } });
  expect(data.final.worker.maxHp).toBe(240);
  const officerCommands = data.commands.filter((command: { actor: string }) => command.actor === 'worker');
  assert(officerCommands.length > 0, 'the campaign CPU fired inside the recorded window');
  expect(officerCommands.every((command: { kind: string }) => command.kind === 'shot'), 'the officer records only his shot activations').toBe(true);

  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(fixture);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-status')).toContainText('СОВПАЛО');
  await expect(page.locator('#replay-details')).toBeEmpty();
  await expect(page.locator('#replay-summary')).toContainText(`шагов ${data.steps}`);
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-total', String(data.steps));

  // Seat labels and ceilings resolve from the recorded Officer lineup, not the slot names.
  const hud = page.locator('#replay-hud');
  await expect(hud).toBeVisible();
  await expect(hud.locator('[data-seat="p1"] .seat-mark')).toHaveText('P1');
  await expect(hud.locator('[data-seat="p1"] strong')).toHaveText('БОКСЁР');
  await expect(hud.locator('[data-seat="p1"] .seat-hp')).toHaveText('200 / 200');
  await expect(hud.locator('[data-seat="p2"] .seat-mark')).toHaveText('P2');
  await expect(hud.locator('[data-seat="p2"] strong')).toHaveText('УЧАСТКОВЫЙ');
  await expect(hud.locator('[data-seat="p2"] .seat-hp')).toHaveText('240 / 240');

  // Playback through the recorded lineup.
  await page.locator('#replay-play').click();
  await page.clock.runFor(600);
  const step = Number(await page.locator('#replay-arena').getAttribute('data-step'));
  expect(step).toBeGreaterThan(0);
  await page.locator('#replay-play').click();
  await expect(page.locator('#replay-play')).toHaveText('ИГРАТЬ');

  // Seek back to zero and reset: the rebuilt runner reaches the same recorded final state.
  await page.locator('#replay-restart').click();
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-step', '0');
  await page.locator('#replay-check').click();
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-summary')).toContainText(`финал ${data.final.phase}`);

  // Played to the end, the strip matches the recorded final vitals; a reset restores both ceilings.
  await page.locator('#replay-play').click();
  await page.clock.runFor(6000);
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-done', 'true');
  await expect(hud.locator('[data-seat="p1"] .seat-hp')).toHaveText(`${data.final.player.hp} / ${data.final.player.maxHp}`);
  await expect(hud.locator('[data-seat="p2"] .seat-hp')).toHaveText(`${data.final.worker.hp} / ${data.final.worker.maxHp}`);
  await page.locator('#replay-restart').click();
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-step', '0');
  await expect(hud.locator('[data-seat="p2"] .seat-hp')).toHaveText('240 / 240');
  expect(errors).toEqual([]);
});

test('a replay naming an unregistered fighter is refused before a session is created', async ({ page }, info) => {
  const fixture = localReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));
  data.config.match.p2 = 'bandit';
  const alien = info.outputPath('alien-fighter.json');
  await writeFile(alien, JSON.stringify(data));

  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(alien);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#replay-status')).toContainText('незарегистрированного бойца');
  await expect(page.locator('#replay-play')).toBeDisabled();
});
