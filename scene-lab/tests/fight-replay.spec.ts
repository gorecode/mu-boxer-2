import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { flashCorePixels } from './muzzle-flash.ts';
import { localReplayFixture, officerReplayFixture, officerReleaseEvent } from './replay-fixture.ts';

// The contract is the model state and the JSON file, not pixels.
const REDUCED = '?renderScale=0.25';
// Warm background pixels under the muzzle square stay below this; the flash core clears it.
const NO_FLASH_MAX = 10;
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

/** The drawn frame itself: the canvas bitmap is the art the model state produced. */
async function canvasArt(page: Page): Promise<string> {
  return page.locator('#replay-arena').evaluate(node => (node as HTMLCanvasElement).toDataURL());
}

/** The runner-driven replay state a checkpoint is compared with: position, vitals, clock and step. */
async function replayState(page: Page): Promise<Record<string, string | number | null>> {
  const arena = page.locator('#replay-arena');
  const hud = page.locator('#replay-hud');
  const [step, time, phase, done, playing, playerX, playerY, workerX, workerY, p1Hp, p2Hp, p1Max, progress] = await Promise.all([
    arena.getAttribute('data-step'), arena.getAttribute('data-time'), arena.getAttribute('data-phase'),
    arena.getAttribute('data-done'), arena.getAttribute('data-playing'),
    arena.getAttribute('data-player-x'), arena.getAttribute('data-player-y'),
    arena.getAttribute('data-worker-x'), arena.getAttribute('data-worker-y'),
    hud.locator('[data-seat="p1"] .seat-hp').textContent(),
    hud.locator('[data-seat="p2"] .seat-hp').textContent(),
    hud.locator('[data-seat="p1"] [role="progressbar"]').getAttribute('aria-valuemax'),
    page.locator('#replay-progress').textContent(),
  ]);
  return { step: Number(step), time, phase, done, playing, playerX, playerY, workerX, workerY, p1Hp, p2Hp, p1Max, progress };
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
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', /countdown|fighting/, { timeout: 20_000 });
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

test('an impossible action checkpoint is refused at import instead of adopted (#557)', async ({ page }, info) => {
  const fixture = officerReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));

  // The reported forged Officer checkpoint: a jab past its duration with an impossible strike.
  data.final.player.action = { kind: 'jab', time: 99, connected: false, contacts: [3] };
  const outOfDuration = info.outputPath('forged-action-time.json');
  await writeFile(outOfDuration, JSON.stringify(data));

  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(outOfDuration);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#replay-status')).toContainText('недопустимое поле «time»');
  await expect(page.locator('#replay-details')).toBeEmpty();
  await expect(page.locator('#replay-play')).toBeDisabled();
  await expect(page.locator('#replay-hud')).toBeHidden();

  // One contact cannot carry two outcomes. The same fact is refused by the moment codec.
  data.final.player.action = { kind: 'counter', time: 0.35, connected: true, contacts: [0], opening: 'block', result: 'hit' };
  const twoOutcomes = info.outputPath('forged-action-outcomes.json');
  await writeFile(twoOutcomes, JSON.stringify(data));
  await page.locator('#replay-file').setInputFiles(twoOutcomes);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#replay-status')).toContainText('недопустимое поле «opening»');
  await expect(page.locator('#replay-play')).toBeDisabled();

  // A legal time with connection data the model cannot produce is refused by its own field.
  data.final.player.action = { kind: 'jab', time: 0.1, connected: false, contacts: [0] };
  const contradictory = info.outputPath('forged-action-connection.json');
  await writeFile(contradictory, JSON.stringify(data));
  await page.locator('#replay-file').setInputFiles(contradictory);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#replay-status')).toContainText('недопустимое поле «connected»');
  await expect(page.locator('#replay-play')).toBeDisabled();

  // The refused files leave no runner behind: the untouched recording is adopted and checked.
  await page.locator('#replay-file').setInputFiles(fixture);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-play')).toBeEnabled();
});

test('a refused replacement file keeps the accepted replay, its position and the controls (#556)', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const accepted = localReplayFixture();
  const officer = officerReplayFixture();
  const officerData = JSON.parse(officer.buffer.toString('utf8'));

  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(accepted);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-ready', 'true');

  const arena = page.locator('#replay-arena');
  const seek = page.locator('#replay-seek');
  const seekStep = page.locator('#replay-seek-step');
  const play = page.locator('#replay-play');
  const status = page.locator('#replay-status');
  const mid = 200;
  await seekStep.fill(String(mid));
  await seekStep.press('Enter');
  await expect(arena).toHaveAttribute('data-step', String(mid));
  await expect(play).toHaveText('ИГРАТЬ');
  // The paused accepted replay at a nonzero step is what every refusal must leave intact.
  const before = await replayState(page);
  const beforeArt = await canvasArt(page);

  const unsupportedControllers = JSON.parse(accepted.buffer.toString('utf8'));
  unsupportedControllers.config.match.controllers.p2 = 'human';
  const unknownFighter = JSON.parse(accepted.buffer.toString('utf8'));
  unknownFighter.config.match.p2 = 'ghost';
  const wrongBuild = JSON.parse(accepted.buffer.toString('utf8'));
  wrongBuild.build = '0000000000000000000000000000000000000000';
  const refused = [
    { name: 'unsupported-controller.json', data: unsupportedControllers, reason: 'человек против AI' },
    { name: 'unknown-fighter.json', data: unknownFighter, reason: 'незарегистрированного бойца' },
    { name: 'wrong-build.json', data: wrongBuild, reason: 'записан на сборке' },
  ];
  for (const entry of refused) {
    const file = info.outputPath(entry.name);
    await writeFile(file, JSON.stringify(entry.data));
    await page.locator('#replay-file').setInputFiles(file);
    await expect(status).toHaveAttribute('data-state', 'error');
    await expect(status, `${entry.name} reports its own reason`).toContainText(entry.reason);
    expect(await replayState(page), `${entry.name} leaves the accepted playback untouched`).toEqual(before);
    await expect(play, `${entry.name} keeps playback available`).toBeEnabled();
    await expect(page.locator('#replay-check')).toBeEnabled();
    await expect(page.locator('#replay-restart')).toBeEnabled();
  }
  expect(await canvasArt(page), 'the accepted frame is not cleared by a refusal').toBe(beforeArt);

  // The accepted replay continues from the preserved step instead of restarting.
  await play.click();
  await expect(arena).toHaveAttribute('data-playing', 'true');
  await page.clock.runFor(100);
  expect(Number(await arena.getAttribute('data-step'))).toBeGreaterThan(mid);
  await play.click();

  // A valid replacement is adopted whole: the new lineup, totals and playback from zero.
  await page.locator('#replay-file').setInputFiles(officer);
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(arena).toHaveAttribute('data-step', '0');
  await expect(arena).toHaveAttribute('data-total', String(officerData.steps));
  await expect(seek).toHaveValue('0');
  await expect(seekStep).toHaveValue('0');
  await expect(page.locator('#replay-hud [data-seat="p2"] strong')).toHaveText('УЧАСТКОВЫЙ');
  await expect(play).toBeEnabled();
  await play.click();
  await page.clock.runFor(100);
  expect(Number(await arena.getAttribute('data-step'))).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('a delayed Replay module keeps the picker disabled and validation independent of the art (#671)', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = officerReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));

  // The entry chunk is held the way a slow connection holds it: the HTML paints
  // without the import handler, while the arena art requests are held separately.
  let releaseModule!: () => void;
  const moduleGate = new Promise<void>(resolve => { releaseModule = resolve; });
  const moduleRequests: string[] = [];
  await page.route(/\/assets\/replay-[^/]+\.js(?:\?|$)/, async route => {
    moduleRequests.push(route.request().url());
    await moduleGate;
    await route.continue();
  });
  let releaseArt!: () => void;
  const artGate = new Promise<void>(resolve => { releaseArt = resolve; });
  const artRequests: string[] = [];
  await page.route('**/art/fight/**', async route => {
    artRequests.push(route.request().url());
    await artGate;
    await route.continue();
  });

  await page.goto('./replay.html', { waitUntil: 'commit' });
  const fileInput = page.locator('#replay-file');
  const status = page.locator('#replay-status');
  const arenaStatus = page.locator('#replay-arena-status');
  const play = page.locator('#replay-play');
  const arena = page.locator('#replay-arena');
  await expect.poll(() => moduleRequests.length, { message: 'the Replay module request is held' }).toBe(1);
  await expect(fileInput).toBeVisible();
  await expect(fileInput, 'the initial HTML renders the picker disabled').toBeDisabled();

  // Released to the browser, the module enables the picker before it asks for art.
  releaseModule();
  await expect(fileInput).toBeEnabled();
  await expect.poll(() => artRequests.length, { message: 'the arena art request is held' }).toBeGreaterThan(0);
  await expect(page.locator('#replay-check')).toBeDisabled();
  await expect(arenaStatus, 'the arena line reports the art load').toHaveAttribute('data-state', 'loading');

  // A single valid selection validates while the art is still loading; playback waits for it.
  await fileInput.setInputFiles(fixture);
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(status).toContainText('СОВПАЛО');
  await expect(page.locator('#replay-check')).toBeEnabled();
  await expect(play, 'playback waits for the arena art').toBeDisabled();
  await expect(arena).toHaveAttribute('data-ready', 'false');

  releaseArt();
  await expect(play, 'Play becomes available after the art loads').toBeEnabled();
  await expect(arena).toHaveAttribute('data-ready', 'true');
  await expect(arenaStatus, 'the arena line reports the ready art').toHaveAttribute('data-state', 'ready');
  await expect(arenaStatus).toContainText('воспроизведение доступно');
  await expect(status, 'the arena load leaves the match result in place').toContainText('СОВПАЛО');

  // A malformed replacement reports its reason and leaves the accepted recording (#556).
  const malformed = JSON.parse(fixture.buffer.toString('utf8'));
  malformed.config.match.p2 = 'ghost';
  const malformedPath = info.outputPath('malformed-replacement.json');
  await writeFile(malformedPath, JSON.stringify(malformed));
  await fileInput.setInputFiles(malformedPath);
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(status).toContainText('незарегистрированного бойца');
  await expect(arena, 'the accepted recording is preserved').toHaveAttribute('data-total', String(data.steps));
  await expect(arena).toHaveAttribute('data-ready', 'true');
  await expect(play).toBeEnabled();
  expect(errors).toEqual([]);
});

test('a failed arena art load does not disable the Replay picker or validation (#671)', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/art/fight/**', route => route.abort());
  await page.goto('./replay.html');
  const fileInput = page.locator('#replay-file');
  const status = page.locator('#replay-status');
  const arenaStatus = page.locator('#replay-arena-status');
  const play = page.locator('#replay-play');
  const arena = page.locator('#replay-arena');
  await expect(fileInput).toBeEnabled();
  await expect(status, 'the arena failure leaves the file line idle').toHaveAttribute('data-state', 'idle');
  await expect(arenaStatus).toHaveAttribute('data-state', 'error');
  await expect(arenaStatus).toContainText('проверка файла работает');
  await fileInput.setInputFiles(officerReplayFixture());
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-check')).toBeEnabled();
  await expect(play).toBeDisabled();
  await expect(arena).toHaveAttribute('data-ready', 'false');
  await expect(arenaStatus, 'the arena line keeps explaining the disabled playback').toHaveAttribute('data-state', 'error');

  // A refused replacement keeps its own reason visible next to the arena failure.
  const malformed = JSON.parse(officerReplayFixture().buffer.toString('utf8'));
  malformed.config.match.p2 = 'ghost';
  const malformedPath = info.outputPath('failed-art-malformed.json');
  await writeFile(malformedPath, JSON.stringify(malformed));
  await fileInput.setInputFiles(malformedPath);
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(status).toContainText('незарегистрированного бойца');
  await expect(arenaStatus).toHaveAttribute('data-state', 'error');
  expect(errors).toEqual([]);
});

test('a late arena failure after an accepted recording keeps the match result and explains disabled Play (#749)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = officerReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));

  // The manifest request is delayed rather than aborted so the import finishes first,
  // then fails with the same non-OK answer a broken art deployment returns.
  let releaseArt!: () => void;
  const artGate = new Promise<void>(resolve => { releaseArt = resolve; });
  const artRequests: string[] = [];
  await page.route('**/art/fight/**', async route => {
    artRequests.push(route.request().url());
    await artGate;
    if (route.request().url().endsWith('manifest.json')) {
      await route.fulfill({ status: 500, contentType: 'text/plain', body: 'manifest unavailable' });
    } else {
      await route.abort();
    }
  });

  await page.goto('./replay.html');
  const fileInput = page.locator('#replay-file');
  const status = page.locator('#replay-status');
  const arenaStatus = page.locator('#replay-arena-status');
  const play = page.locator('#replay-play');
  const arena = page.locator('#replay-arena');
  await expect.poll(() => artRequests.length, { message: 'the arena art request is held' }).toBeGreaterThan(0);
  await expect(arenaStatus).toHaveAttribute('data-state', 'loading');

  // The accepted recording validates while the art is still on its way.
  await fileInput.setInputFiles(fixture);
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(status).toContainText('СОВПАЛО');
  await expect(arena).toHaveAttribute('data-total', String(data.steps));
  await expect(page.locator('#replay-check')).toBeEnabled();
  await expect(play).toBeDisabled();
  await expect(arenaStatus).toHaveAttribute('data-state', 'loading');

  // The failure lands after the file result owns its line: the match survives,
  // Check stays available, Play stays disabled and the arena line says why.
  releaseArt();
  await expect(arenaStatus).toHaveAttribute('data-state', 'error');
  await expect(arenaStatus).toContainText('Не загрузился список рисунков.');
  await expect(arenaStatus).toContainText('проигрывание недоступно');
  await expect(status, 'the accepted match result is preserved').toHaveAttribute('data-state', 'match');
  await expect(status).toContainText('СОВПАЛО');
  await expect(page.locator('#replay-summary')).toContainText(`шагов ${data.steps}`);
  await expect(page.locator('#replay-details')).toBeEmpty();
  await expect(page.locator('#replay-check')).toBeEnabled();
  await expect(play, 'playback still waits for the arena art').toBeDisabled();
  await expect(arena).toHaveAttribute('data-ready', 'false');
  await expect(arena).toHaveAttribute('data-total', String(data.steps));

  // Check still re-runs against the preserved recording.
  await page.locator('#replay-check').click();
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(status).toContainText('СОВПАЛО');
  await expect(arenaStatus).toHaveAttribute('data-state', 'error');
  expect(errors).toEqual([]);
});

test('a contradictory single-contact checkpoint is refused alone and as a replacement at a nonzero step (#579)', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const forged = JSON.parse(officerReplayFixture().buffer.toString('utf8'));
  // The reported contradiction: strike 0 is the sole contact, so the model writes one outcome.
  forged.final.player.action = { kind: 'counter', time: 0.35, connected: true, contacts: [0], opening: 'block', result: 'hit' };
  const contradictory = info.outputPath('forged-counter-outcomes.json');
  await writeFile(contradictory, JSON.stringify(forged));

  // Alone, the file is refused by its contradictory opening and never reaches the runner.
  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto('./replay.html');
  const status = page.locator('#replay-status');
  await page.locator('#replay-file').setInputFiles(contradictory);
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(status).toContainText('недопустимое поле «opening»');
  await expect(page.locator('#replay-details')).toBeEmpty();
  await expect(page.locator('#replay-play')).toBeDisabled();
  await expect(page.locator('#replay-restart')).toBeDisabled();
  await expect(page.locator('#replay-hud')).toBeHidden();

  // The accepted recording is the reference the refused replacement must not disturb.
  await page.locator('#replay-file').setInputFiles(localReplayFixture());
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-ready', 'true');
  const arena = page.locator('#replay-arena');
  const seekStep = page.locator('#replay-seek-step');
  const play = page.locator('#replay-play');
  const mid = 200;
  await seekStep.fill(String(mid));
  await seekStep.press('Enter');
  await expect(arena).toHaveAttribute('data-step', String(mid));
  const before = await replayState(page);
  const beforeArt = await canvasArt(page);

  await page.locator('#replay-file').setInputFiles(contradictory);
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(status).toContainText('недопустимое поле «opening»');
  expect(await replayState(page), 'the accepted recording and its step survive the refusal').toEqual(before);
  expect(await canvasArt(page), 'the accepted frame is not cleared by the refusal').toBe(beforeArt);
  await expect(play).toBeEnabled();
  await play.click();
  await expect(arena).toHaveAttribute('data-playing', 'true');
  await page.clock.runFor(100);
  expect(Number(await arena.getAttribute('data-step'))).toBeGreaterThan(mid);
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
  await page.locator('#replay-seek').focus();
  await page.keyboard.press('Home');
  await expect(page.locator('#replay-arena')).toHaveAttribute('data-step', '0');
  await expect(page.locator('#replay-seek')).toHaveValue('0');
  await expect(page.locator('#replay-seek-step')).toHaveValue('0');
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

test('seeking rebuilds recorded positions, vitals and art, and playback continues from the selected step (#558)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = officerReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));
  expect(data.steps).toBe(431);
  // One recorded step per drawn frame (#667). A batched frame keeps a muzzle
  // flash at full brightness for every step it grouped, while a seek ages that
  // flash, so the pixel compare is not stable across hosts unless playback
  // draws the checkpoint on its own step. The bullet is still in flight here:
  // the flash has expired and the impact has not happened.
  const checkpoint = officerReleaseEvent().step + 20;
  await page.addInitScript(() => {
    const slots: FrameRequestCallback[] = [];
    let now = 0;
    window.requestAnimationFrame = callback => { slots.push(callback); return slots.length; };
    (window as unknown as { __frameStep: (ms: number) => void }).__frameStep = (ms: number) => {
      now += ms;
      slots.shift()?.(now);
    };
  });
  const frameStep = (ms: number): Promise<void> =>
    page.evaluate(explicit => (window as unknown as { __frameStep: (ms: number) => void }).__frameStep(explicit), ms);
  const pump = async (done: () => Promise<boolean>, limit = 800): Promise<void> => {
    for (let i = 0; i < limit && !await done(); i++) await frameStep(1000 / 120);
  };

  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(fixture);
  const arena = page.locator('#replay-arena');
  const seek = page.locator('#replay-seek');
  const seekStep = page.locator('#replay-seek-step');
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await pump(async () => (await arena.getAttribute('data-ready')) === 'true');
  await expect(arena).toHaveAttribute('data-ready', 'true');
  await expect(arena).toHaveAttribute('data-total', String(data.steps));
  await expect(seek).toBeEnabled();
  await expect(seek).toHaveAttribute('max', String(data.steps));
  await expect(seek).toHaveValue('0');
  await expect(seekStep).toBeEnabled();
  await expect(seekStep).toHaveAttribute('max', String(data.steps));
  await expect(seekStep).toHaveValue('0');

  const initial = await replayState(page);
  expect(initial.step).toBe(0);
  expect(initial.p1Hp).toBe(`${data.final.player.maxHp} / ${data.final.player.maxHp}`);
  expect(initial.p2Hp).toBe(`${data.final.worker.maxHp} / ${data.final.worker.maxHp}`);
  const initialArt = await canvasArt(page);

  // Sequential playback is the reference for the recorded final checkpoint.
  await page.locator('#replay-play').click();
  await pump(async () => (await arena.getAttribute('data-done')) === 'true', data.steps + 30);
  await expect(arena).toHaveAttribute('data-done', 'true');
  const sequentialFinal = await replayState(page);
  const sequentialFinalArt = await canvasArt(page);
  expect(sequentialFinal.step).toBe(data.steps);
  expect(sequentialFinal.p1Hp).toBe(`${data.final.player.hp} / ${data.final.player.maxHp}`);
  expect(sequentialFinal.p2Hp).toBe(`${data.final.worker.hp} / ${data.final.worker.maxHp}`);

  // Restart returns to zero and both position controls follow.
  await page.locator('#replay-restart').click();
  await expect(arena).toHaveAttribute('data-step', '0');
  await expect(seek).toHaveValue('0');
  await expect(seekStep).toHaveValue('0');

  // Sequential playback to an intermediate checkpoint the seek must reproduce.
  // The checkpoint sits between the release and the arrival: the in-flight bullet
  // is state-drawn, while the host's flash and impact bursts belong to their own
  // frames and are not replay state.
  await page.locator('#replay-play').click();
  await pump(async () => Number(await arena.getAttribute('data-step')) >= checkpoint);
  await page.locator('#replay-play').click();
  await expect(page.locator('#replay-play')).toHaveText('ИГРАТЬ');
  const sequentialMid = await replayState(page);
  const mid = Number(sequentialMid.step);
  expect(mid).toBe(checkpoint);
  expect(mid).toBeGreaterThan(255);
  expect(mid).toBeLessThan(data.steps - 40);
  expect(sequentialMid.phase).toBe('fighting');
  const sequentialMidArt = await canvasArt(page);
  expect(sequentialMidArt, 'the checkpoint draws a different frame than step zero').not.toBe(initialArt);

  // Keyboard: Home rewinds to zero, one arrow moves exactly one recorded step.
  await seek.focus();
  await page.keyboard.press('Home');
  await expect(arena).toHaveAttribute('data-step', '0');
  await expect(seek).toHaveValue('0');
  await expect(seekStep).toHaveValue('0');
  expect(await replayState(page)).toEqual(initial);
  expect(await canvasArt(page)).toBe(initialArt);
  await page.keyboard.press('ArrowRight');
  await expect(arena).toHaveAttribute('data-step', '1');
  await expect(seekStep).toHaveValue('1');
  await page.keyboard.press('Home');
  await expect(arena).toHaveAttribute('data-step', '0');

  // Keyboard: typing the checkpoint's step reconstructs the same state and the same pixels.
  await seekStep.fill(String(mid));
  await seekStep.press('Enter');
  await expect(arena).toHaveAttribute('data-step', String(mid));
  await expect(seek).toHaveValue(String(mid));
  await expect(seekStep).toHaveValue(String(mid));
  expect(await replayState(page)).toEqual(sequentialMid);
  expect(await canvasArt(page)).toBe(sequentialMidArt);

  // Pointer: a click on the track seeks to a proportional position and redraws it.
  const box = await seek.boundingBox();
  expect(box).toBeTruthy();
  await seek.click({ position: { x: box!.width / 2, y: box!.height / 2 } });
  const pointerStep = Number(await arena.getAttribute('data-step'));
  expect(pointerStep).toBeGreaterThan(Math.floor(data.steps * 0.3));
  expect(pointerStep).toBeLessThan(Math.ceil(data.steps * 0.7));
  await expect(seek).toHaveValue(String(pointerStep));
  await expect(seekStep).toHaveValue(String(pointerStep));

  // Keyboard: End reconstructs the recorded final checkpoint, matching sequential playback.
  await seek.focus();
  await page.keyboard.press('End');
  await expect(arena).toHaveAttribute('data-step', String(data.steps));
  await expect(arena).toHaveAttribute('data-done', 'true');
  expect(await replayState(page)).toEqual(sequentialFinal);
  expect(await canvasArt(page)).toBe(sequentialFinalArt);

  // Playback after a seek continues from the selected position to the same verified final state.
  await page.locator('#replay-restart').click();
  await expect(arena).toHaveAttribute('data-step', '0');
  await seekStep.fill(String(mid));
  await seekStep.press('Enter');
  await expect(arena).toHaveAttribute('data-step', String(mid));
  await page.locator('#replay-play').click();
  await expect(arena).toHaveAttribute('data-playing', 'true');
  await pump(async () => Number(await arena.getAttribute('data-step')) > mid, 8);
  const resumed = Number(await arena.getAttribute('data-step'));
  expect(resumed, 'playback starts from the selected step, not from zero').toBeGreaterThan(mid);
  expect(resumed).toBeLessThan(data.steps);
  await pump(async () => (await arena.getAttribute('data-done')) === 'true', data.steps + 30);
  await expect(arena).toHaveAttribute('data-done', 'true');
  expect(await replayState(page)).toEqual(sequentialFinal);
  expect(await canvasArt(page)).toBe(sequentialFinalArt);

  await page.locator('#replay-restart').click();
  await expect(arena).toHaveAttribute('data-step', '0');
  expect(errors).toEqual([]);
});

test('a replay seek ages the Officer muzzle flash exactly like playback (#663, #667)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  // One replay step per drawn frame (#667): the harness replaces requestAnimationFrame
  // with a pump advancing fake time by exactly one 120 Hz step per frame, so the page's
  // own playback loop draws the compared steps exactly and deterministically.
  await page.addInitScript(() => {
    const slots: FrameRequestCallback[] = [];
    let now = 0;
    window.requestAnimationFrame = callback => { slots.push(callback); return slots.length; };
    (window as unknown as { __frameStep: (ms: number) => void }).__frameStep = (ms: number) => {
      now += ms;
      slots.shift()?.(now);
    };
  });
  const frameStep = (ms: number): Promise<void> =>
    page.evaluate(explicit => (window as unknown as { __frameStep: (ms: number) => void }).__frameStep(explicit), ms);
  const fixture = officerReplayFixture();
  const release = officerReleaseEvent();
  const muzzle = { x: release.x, y: combatData.arena.ground - release.y };
  // A tight square around the muzzle counts the flash core only: the released
  // bullet's tracer leaves it within the 42 ms fade this test compares (#732).
  const core = () => flashCorePixels(page, muzzle, 24, '#replay-arena');

  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(fixture);
  const arena = page.locator('#replay-arena');
  const seekStep = page.locator('#replay-seek-step');
  const play = page.locator('#replay-play');
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  // The pump owns every frame: idle frames draw the art as soon as loading settles.
  for (let i = 0; i < 400 && (await arena.getAttribute('data-ready')) !== 'true'; i++) {
    await frameStep(16.8);
  }
  await expect(arena).toHaveAttribute('data-ready', 'true');

  const seekTo = async (step: number): Promise<void> => {
    await seekStep.fill(String(step));
    await seekStep.press('Enter');
    await expect(arena).toHaveAttribute('data-step', String(step));
  };
  const playTo = async (step: number): Promise<void> => {
    await play.click();
    for (let i = 0; i < 400 && Number(await arena.getAttribute('data-step')) < step; i++) {
      await frameStep(1000 / 120);
    }
    await expect(arena).toHaveAttribute('data-step', String(step));
    await play.click();
    await expect(play).toHaveText('ИГРАТЬ');
  };

  // Ordinary batched playback still draws a newly released flash: each pumped frame
  // runs two recorded steps before its draw, and the fresh flash keeps a full draw.
  await play.click();
  for (let i = 0; i < 400 && Number(await arena.getAttribute('data-step')) < release.step; i++) {
    await frameStep(16.8);
  }
  const live = Number(await arena.getAttribute('data-step'));
  expect(live, 'the pause caught the release inside its lifetime').toBeGreaterThanOrEqual(release.step);
  expect(live, 'the drawn frame is the release frame, not a later one').toBeLessThan(release.step + 13);
  await play.click();
  await expect(play).toHaveText('ИГРАТЬ');
  expect(await core(), 'batched playback draws the fresh flash').toBeGreaterThan(250);

  // Sequential batched playback runs the same flash out: at 100 ms after the
  // release the muzzle is clean again.
  await play.click();
  for (let i = 0; i < 400 && Number(await arena.getAttribute('data-step')) < release.step + 12; i++) {
    await frameStep(16.8);
  }
  await play.click();
  await expect(play).toHaveText('ИГРАТЬ');
  expect(Number(await arena.getAttribute('data-step'))).toBeGreaterThanOrEqual(release.step + 12);
  expect(await core(), 'sequential playback expires the flash by 100 ms').toBeLessThan(NO_FLASH_MAX);

  // One step per frame is the playback reference (#667): the release frame itself
  // draws at full life and five steps later, at 41.7 ms, the fade is still visible.
  await seekTo(release.step - 8);
  await playTo(release.step);
  const playbackRelease = await core();
  await playTo(release.step + 5);
  const playbackFade = await core();
  expect(playbackRelease, 'one-step playback draws the release frame at full brightness').toBeGreaterThan(250);
  expect(playbackFade, 'one-step playback still fades visibly 41.7 ms after the release').toBeGreaterThan(NO_FLASH_MAX);
  expect(playbackFade, 'the 41.7 ms fade is well below the full flash').toBeLessThan(playbackRelease / 3);

  // The seek paths answer with the same age rule: release−1 and +6 are empty,
  // the release step is the full draw, and +1 and +5 match one-step playback.
  const seekBar = page.locator('#replay-seek');
  const playbackAt = async (delta: number): Promise<number> => {
    await seekTo(release.step + delta - 1);
    await playTo(release.step + delta);
    return core();
  };
  await seekTo(release.step - 1);
  expect(await core(), 'a seek to the step before the release shows no flash').toBeLessThan(NO_FLASH_MAX);
  await expect(seekBar).toHaveValue(String(release.step - 1));
  await expect(seekStep).toHaveValue(String(release.step - 1));
  expect(await playbackAt(-1), 'playback of the step before the release shows no flash').toBeLessThan(NO_FLASH_MAX);
  await seekTo(release.step);
  expect(await core(), 'a seek to the release step keeps the full first draw').toBe(playbackRelease);
  const playbackOne = await playbackAt(1);
  await seekTo(release.step + 1);
  const seekOne = await core();
  expect(seekOne, 'a seek one step after the release shows the aged flash').toBeGreaterThan(NO_FLASH_MAX);
  expect(seekOne, 'the one-step fade matches playback').toBe(playbackOne);
  await seekTo(release.step + 5);
  const seekFade = await core();
  expect(seekFade, 'a seek 41.7 ms after the release still fades visibly').toBeGreaterThan(NO_FLASH_MAX);
  expect(seekFade, 'the seek fade matches the playback fade at +41.7 ms').toBe(playbackFade);
  expect(seekFade, 'the +5 fade is well below the full flash').toBeLessThan(playbackRelease / 3);
  await seekTo(release.step);
  const workerWhenFired = Number(await arena.getAttribute('data-worker-x'));
  await seekTo(release.step + 5);
  expect(await core(), 'a repeated seek keeps the same +5 fade at the released muzzle').toBe(seekFade);
  const workerLater = Number(await arena.getAttribute('data-worker-x'));
  if (Math.abs(workerLater - workerWhenFired) > 8) {
    const followed = await flashCorePixels(page, { x: muzzle.x + (workerLater - workerWhenFired), y: muzzle.y }, 80, '#replay-arena');
    expect(followed, 'the flash stays on the released muzzle after the shooter moves').toBeLessThan(NO_FLASH_MAX);
  }
  await seekTo(release.step + 6);
  expect(await core(), 'a seek to 50 ms after the release shows nothing').toBeLessThan(NO_FLASH_MAX);
  expect(await playbackAt(6), 'playback at release+6 shows nothing').toBeLessThan(NO_FLASH_MAX);
  await seekTo(release.step + 12);
  expect(await core(), 'a seek to 100 ms after the release agrees with playback').toBeLessThan(NO_FLASH_MAX);
  await seekTo(release.step + 18);
  expect(await core(), 'a seek 150 ms after the release stays clean').toBeLessThan(NO_FLASH_MAX);

  // Pause holds the aged flash and the runner step; the slider stays with it.
  await seekTo(release.step + 5);
  const paused = await core();
  for (let i = 0; i < 4; i++) await frameStep(16.8);
  expect(await core(), 'pause does not age or clear the flash').toBe(paused);
  await expect(arena).toHaveAttribute('data-step', String(release.step + 5));
  await expect(arena).toHaveAttribute('data-playing', 'false');
  await expect(seekBar).toHaveValue(String(release.step + 5));

  // One pumped frame can cross the whole interval. The first-draw brightness
  // rule must not resurrect a release the batch has already stepped past.
  await seekTo(release.step - 1);
  await play.click();
  // stop() clears the playback clock, so the first pumped frame only arms it.
  await frameStep(1);
  await frameStep(80);
  await play.click();
  await expect(play).toHaveText('ИГРАТЬ');
  const jumped = Number(await arena.getAttribute('data-step'));
  expect(jumped, 'the long frame stepped past the flash interval').toBeGreaterThanOrEqual(release.step + 6);
  expect(await core(), 'a batch that jumps past expiry draws no flash').toBeLessThan(NO_FLASH_MAX);

  // Replacing the recording drops the previous presentation, including a live flash.
  await seekTo(release.step);
  expect(await core(), 'the release is visible again before the file is replaced').toBe(playbackRelease);
  await page.locator('#replay-file').setInputFiles(fixture);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(arena).toHaveAttribute('data-step', '0');
  expect(await core(), 'a replacement file does not keep the previous flash').toBeLessThan(NO_FLASH_MAX);

  // A restart clears the effect world with the runner. The step field may still
  // show the pre-replacement value, so commit a different step before seeking back.
  await seekStep.fill('0');
  await seekStep.press('Enter');
  await expect(arena).toHaveAttribute('data-step', '0');
  await seekTo(release.step);
  await page.locator('#replay-restart').click();
  await expect(arena).toHaveAttribute('data-step', '0');
  expect(await core(), 'a restart leaves no flash behind').toBeLessThan(NO_FLASH_MAX);
  expect(errors).toEqual([]);
});

test('the focused replay slider follows playback and the first arrow pauses one step ahead (#578)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = officerReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));

  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(fixture);
  const arena = page.locator('#replay-arena');
  const seek = page.locator('#replay-seek');
  const seekStep = page.locator('#replay-seek-step');
  const progress = page.locator('#replay-progress');
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'match');
  await expect(arena).toHaveAttribute('data-ready', 'true');

  // Playback advances while the range itself holds keyboard focus: its value,
  // accessible text and the progress output all report the same current step.
  await page.locator('#replay-play').click();
  await expect(page.locator('#replay-play')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(seek).toBeFocused();
  await page.clock.runFor(1200);
  const frozen = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(frozen + 500));
  const playing = Number(await arena.getAttribute('data-step'));
  expect(await arena.getAttribute('data-playing')).toBe('true');
  expect(playing).toBeGreaterThan(100);
  await expect(seek).toHaveValue(String(playing));
  await expect(seek).toHaveAttribute('aria-valuetext', `шаг ${playing} из ${data.steps}`);
  await expect(progress).toContainText(`шаг ${playing} / ${data.steps}`);

  // The first keyboard adjustment starts from the step that is shown, not from zero.
  await page.keyboard.press('ArrowRight');
  const next = playing + 1;
  await expect(arena).toHaveAttribute('data-step', String(next));
  await expect(arena).toHaveAttribute('data-playing', 'false');
  await expect(seek).toHaveValue(String(next));
  await expect(seekStep).toHaveValue(String(next));
  await expect(seek).toHaveAttribute('aria-valuetext', `шаг ${next} из ${data.steps}`);

  // Exact step entry, Home, End and Play from the selected position keep working.
  await seekStep.fill('300');
  await seekStep.press('Enter');
  await expect(arena).toHaveAttribute('data-step', '300');
  await expect(seek).toHaveValue('300');
  await seek.focus();
  await page.keyboard.press('Home');
  await expect(arena).toHaveAttribute('data-step', '0');
  await expect(seek).toHaveValue('0');
  await page.keyboard.press('End');
  await expect(arena).toHaveAttribute('data-step', String(data.steps));
  await expect(arena).toHaveAttribute('data-done', 'true');
  await expect(seek).toHaveValue(String(data.steps));
  await page.keyboard.press('Home');
  await seekStep.fill('200');
  await seekStep.press('Enter');
  await expect(arena).toHaveAttribute('data-step', '200');
  await page.locator('#replay-play').click();
  await expect(arena).toHaveAttribute('data-playing', 'true');
  await page.clock.runFor(100);
  const resumed = Number(await arena.getAttribute('data-step'));
  expect(resumed, 'playback starts from the selected step').toBeGreaterThan(200);
  await expect(seek).toHaveValue(String(resumed));
  await page.locator('#replay-play').click();
  expect(errors).toEqual([]);
});

test('a replay naming an unregistered fighter is refused before a session is created', async ({ page }, info) => {
  const fixture = localReplayFixture();
  const data = JSON.parse(fixture.buffer.toString('utf8'));
  data.config.match.p2 = 'ghost';
  const alien = info.outputPath('alien-fighter.json');
  await writeFile(alien, JSON.stringify(data));

  await page.goto('./replay.html');
  await page.locator('#replay-file').setInputFiles(alien);
  await expect(page.locator('#replay-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#replay-status')).toContainText('незарегистрированного бойца');
  await expect(page.locator('#replay-play')).toBeDisabled();
});
