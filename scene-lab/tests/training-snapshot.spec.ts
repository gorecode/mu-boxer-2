import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';

// The default 30s limit is inside the max measured on 2 CI workers.
test.setTimeout(60_000);

// Both tests compare moment snapshots digit for digit through data attributes and DOM text,
// no pixel or draw contracts, so the whole file uses the reduced raster.
const REDUCED = '?renderScale=0.25';

/** Restoration evidence is recorded locally; the CI browser has no Playwright ffmpeg, so the same test runs there without video. */
test.use({ video: process.env.CI ? 'off' : { mode: 'on', size: { width: 720, height: 844 } } });

async function begin(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'true');
}
async function reload(page: Page): Promise<void> {
  await page.goto(`./fight.html${REDUCED}`); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-20T10:30:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'true');
}
async function walkRight(page: Page, milliseconds: number): Promise<void> {
  await page.keyboard.down('d'); await page.clock.runFor(milliseconds); await page.keyboard.up('d'); await page.clock.runFor(120);
}
async function keyboardCommand(page: Page): Promise<void> {
  for (const key of ['a', 'd']) { await page.keyboard.press(key); await page.clock.runFor(45); }
  await page.keyboard.press('n'); await page.clock.runFor(20);
}
async function pick(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(path);
}
/** Real clicks on the step button; with a pace the flight stays visible in the recording. */
async function step(page: Page, times: number, pace = 0): Promise<void> {
  if (!pace) { await page.locator('#training-step').evaluate((button: HTMLButtonElement, count) => { for (let i = 0; i < count; i++) button.click(); }, times); return; }
  for (let i = 0; i < times; i++) { await page.locator('#training-step').click(); await page.waitForTimeout(pace); }
}
const attr = async (page: Page, key: string) => (await page.locator('#arena').getAttribute(`data-${key}`)) ?? '';
/** Everything the page shows about the moment, as exact strings: a restored moment must match digit for digit. */
async function moment(page: Page) {
  const fighters = ['x', 'y', 'action', 'reaction', 'stop', 'action-time', 'hand', 'facing', 'contacts', 'cel', 'guard', 'dodge']
    .flatMap(key => [`player-${key}`, `worker-${key}`]);
  const keys = [...fighters, 'time', 'transfer', 'transfer-time', 'combo', 'ai-intent', 'worker-stage', 'worker-stage-time', 'gap', 'player-block', 'worker-block', 'phase'];
  return Object.fromEntries([...await Promise.all(keys.map(async key => [key, await attr(page, key)] as const)),
    ['playerHp', await page.locator('#player-hp').textContent()], ['workerHp', await page.locator('#worker-hp').textContent()],
    ['technique', await page.locator('#player-technique').textContent()], ['stats', await page.locator('#training-stats').textContent()]]);
}

test('a moment file survives a reload: corrupt files change nothing, the valid one restores the frozen flight and the same landing', async ({ page }, info) => {
  test.slow(); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  // The desktop recording keeps the arena and the training panel in one frame.
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1280, height: 1500 });
  await begin(page); const arena = page.locator('#arena');
  await page.locator('#edit-attack').selectOption('overhand'); await page.locator('#edit-duration').fill('300'); await page.locator('#edit-duration').press('Tab');
  await expect(page.locator('#training-status')).toHaveText('Фаза обновлена. Изменения действуют и в бою.');
  await page.locator('#training-freeze').click(); await page.clock.runFor(1000);
  await page.locator('#training-health').click(); await expect(arena).toHaveAttribute('data-gap', 'false');
  await page.locator('#training-dummy').selectOption('after-hit'); await arena.focus();
  await walkRight(page, 850);
  await keyboardCommand(page); await expect(arena).toHaveAttribute('data-player-action', 'heelSlide');
  await page.clock.runFor(140); await expect(arena).toHaveAttribute('data-transfer', 'worker');
  await page.clock.runFor(300); await page.locator('#training-freeze').click();
  await expect(arena).toHaveAttribute('data-frozen', 'true'); await expect(arena).toHaveAttribute('data-transfer', 'worker');
  expect(Number(await attr(page, 'worker-y'))).toBeGreaterThan(150);
  await page.locator('#training-speed').selectOption('0.25');
  const saved = await moment(page);
  await expect(page.locator('#training-export')).toBeEnabled(); await expect(page.locator('#training-import')).toBeEnabled();
  const downloadPromise = page.waitForEvent('download'); await page.locator('#training-export').click();
  const download = await downloadPromise, path = (await download.path())!;
  expect(download.suggestedFilename()).toMatch(/^mu-boxer-moment-street-after-hit-[\d.]+s\.json$/);
  expect(await moment(page)).toEqual(saved); await expect(page.locator('#training-status')).toHaveText('Файл момента сохранён.');
  const data = JSON.parse(await readFile(path, 'utf8'));
  await copyFile(path, info.outputPath('example-moment.json'));
  expect(data.kind).toBe('mu-boxer-training-snapshot'); expect(data.version).toBe(1);
  expect(data.rules).toEqual({ version: RULES_IDENTITY_VERSION, digest: expect.stringMatching(/^[0-9a-f]{16}$/) });
  expect(data.state.transfer.victim).toBe('worker'); expect(data.state.training.dummy).toBe('after-hit');
  expect(data.options).toEqual({ speed: 0.25, hitboxes: true }); expect(data.profile.kind).toBe('mu-boxer-moves'); expect(data.profile.moves.overhand.cels[0].duration).toBe(.3);
  for (const field of ['held', 'commands', 'buffered', 'comboQueue', 'events']) expect(field in data.state).toBe(false);
  await step(page, 70);
  const landing = await moment(page);
  expect(landing.transfer).toBe(''); expect(landing['worker-y']).toBe('0.0');
  expect(Number(landing['worker-x'])).toBeLessThan(Number(landing['player-x']));
  expect(landing.workerHp).toBe('220 / 240'); expect(landing['player-facing']).toBe('1'); expect(landing['player-action']).toBe('heelSlide');

  await reload(page);
  await page.locator('#edit-attack').selectOption('overhand'); await expect(page.locator('#edit-duration')).toHaveValue('380');
  await page.locator('#hitboxes').uncheck();
  await page.locator('#training-freeze').click(); await page.clock.runFor(1000); await arena.focus(); await walkRight(page, 300);
  await page.locator('#training-freeze').click(); await expect(arena).toHaveAttribute('data-frozen', 'true');
  await expect(page.locator('#training-import')).toBeEnabled(); await expect(page.locator('#edit-undo')).toBeDisabled(); await expect(page.locator('#hitboxes')).not.toBeChecked();
  const before = await moment(page);
  expect(before).not.toEqual(saved); expect(before.transfer).toBe(''); expect(before['player-x']).not.toBe(saved['player-x']);
  const corruptState = info.outputPath('corrupt-state.json'), broken = JSON.parse(await readFile(path, 'utf8'));
  broken.state.worker.hp = 0; await writeFile(corruptState, JSON.stringify(broken));
  await pick(page, corruptState); await expect(page.locator('#training-status')).toHaveText('Снимок: Рабочий: недопустимое поле «hp».');
  const kinds = Object.keys(broken.profile.moves), lastKind = kinds[kinds.length - 1];
  broken.state.worker.hp = 101; broken.profile.moves[lastKind].cels.at(-1).duration = 0;
  const corruptProfile = info.outputPath('corrupt-profile.json'); await writeFile(corruptProfile, JSON.stringify(broken));
  await pick(page, corruptProfile); await expect(page.locator('#training-status')).toContainText('недопустимая длительность');
  await pick(page, corruptState); await expect(page.locator('#training-status')).toHaveText('Снимок: Рабочий: недопустимое поле «hp».');
  await page.clock.runFor(500);
  expect(await moment(page)).toEqual(before); await expect(page.locator('#training-dummy')).toHaveValue('idle'); await expect(page.locator('#training-speed')).toHaveValue('1');
  await expect(page.locator('#edit-undo')).toBeDisabled(); await expect(page.locator('#edit-attack')).toHaveValue('overhand'); await expect(page.locator('#edit-duration')).toHaveValue('380');
  await expect(page.locator('#hitboxes')).not.toBeChecked();
  const source = async () => JSON.parse(await readFile(path, 'utf8')) as { rules: { version: number; digest: string } };
  const forged = await source(); forged.rules.digest = 'f'.repeat(16);
  const forgedRules = info.outputPath('forged-rules.json'); await writeFile(forgedRules, JSON.stringify(forged));
  await pick(page, forgedRules); await expect(page.locator('#training-status')).toContainText('изменились после записи');
  const stale = await source(); stale.rules.version += 1;
  const staleRules = info.outputPath('stale-rules.json'); await writeFile(staleRules, JSON.stringify(stale));
  await pick(page, staleRules); await expect(page.locator('#training-status')).toContainText(`версия механики ${RULES_IDENTITY_VERSION + 1} вместо ${RULES_IDENTITY_VERSION}`);
  const legacy = await source() as { rules?: unknown }; delete legacy.rules;
  const legacyMoment = info.outputPath('legacy-moment.json'); await writeFile(legacyMoment, JSON.stringify(legacy));
  await pick(page, legacyMoment); await expect(page.locator('#training-status')).toContainText('нет идентификатора правил');
  await page.clock.runFor(500);
  expect(await moment(page)).toEqual(before); await expect(page.locator('#edit-undo')).toBeDisabled();

  await pick(page, path);
  await expect(page.locator('#training-status')).toHaveText('Момент восстановлен из файла, профиль приёмов применён. Выполните шаг или пустите бой.');
  await expect(page.locator('#training-freeze')).toHaveText('ПУСТИТЬ'); await expect(page.locator('#training-step')).toBeEnabled();
  await expect(page.locator('#training-dummy')).toHaveValue('after-hit'); await expect(page.locator('#training-speed')).toHaveValue('0.25');
  await expect(page.locator('#edit-duration')).toHaveValue('300'); await expect(page.locator('#edit-undo')).toBeEnabled(); await expect(page.locator('#hitboxes')).toBeChecked();
  expect(await moment(page)).toEqual(saved);
  await page.clock.runFor(1000); expect(await moment(page)).toEqual(saved);
  await arena.focus(); await page.keyboard.down('d'); await page.keyboard.up('d'); await page.clock.runFor(200);
  expect(await moment(page)).toEqual(saved); await expect(arena).toHaveAttribute('data-buffered', ''); await expect(arena).toHaveAttribute('data-combo-queue', '');
  await step(page, 20, 60); await step(page, 50);
  expect(await moment(page)).toEqual(landing);
  await page.locator('#training-panel').screenshot({ path: info.outputPath('training-snapshot-restore.png') });
  await page.clock.resume(); await page.locator('#training-freeze').click(); await page.waitForTimeout(1500);
  await expect(arena).toHaveAttribute('data-frozen', 'false'); expect(Number(await attr(page, 'time'))).toBeGreaterThan(Number(landing.time));
  await expect(page.locator('#worker-hp')).toHaveText('220 / 240'); await expect(arena).toHaveAttribute('data-transfer', '');
  await expect(arena).toHaveAttribute('data-player-action', ''); await expect(arena).toHaveAttribute('data-player-facing', '-1'); await expect(arena).toHaveAttribute('data-worker-facing', '1');
  await expect(arena).toHaveAttribute('data-worker-reaction', '');
  expect(errors).toEqual([]);
  await page.close();
  if (info.project.name === 'desktop') await page.video()?.saveAs(info.outputPath('training-snapshot-restore.webm'));
});

/** The training fight with the Officer selected in the intro's lineup selector (#516). */
async function beginOfficer(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.locator('#lineup-p2').selectOption('officer');
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'true');
  await expect(page.locator('#arena')).toHaveAttribute('data-player-character', 'boxer');
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'officer');
}

test('a selected Officer moment round trips identity, phase, pause and vitals; rejected content leaves the session intact (#516)', async ({ page }, info) => {
  test.slow(); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1280, height: 1500 });
  await beginOfficer(page);
  const arena = page.locator('#arena');
  // The CPU dummy is the Officer: his own policy walks him while the moment runs.
  await page.locator('#training-dummy').selectOption('cpu');
  // A longer run lets the Officer finish his first specials and walk his band; the
  // shot's travel keeps the folder and the approach in the same window.
  await page.clock.runFor(1600);
  await page.locator('#training-freeze').click();
  await expect(arena).toHaveAttribute('data-frozen', 'true');
  expect(Number(await attr(page, 'worker-x'))).not.toBe(1170);
  const saved = await moment(page);
  await page.locator('#training-export').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#training-export').click();
  const download = await downloadPromise, path = (await download.path())!;
  expect(download.suggestedFilename()).toMatch(/^mu-boxer-moment-street-cpu-[\d.]+s\.json$/);
  const data = JSON.parse(await readFile(path, 'utf8')) as { match: { p1: string; p2: string; controllers: { p1: string; p2: string } } };
  expect(data.match).toEqual({ p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } });
  expect(await moment(page)).toEqual(saved);

  // A default-lineup page imports the Officer moment: the same seats, pause and vitals come back.
  await reload(page);
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'worker');
  await page.locator('#training-freeze').click();
  await expect(arena).toHaveAttribute('data-frozen', 'true');
  const before = await moment(page);
  expect(before).not.toEqual(saved);
  await pick(page, path);
  await expect(page.locator('#training-status')).toHaveText('Момент восстановлен из файла. Выполните шаг или пустите бой.');
  await expect(arena).toHaveAttribute('data-frozen', 'true');
  await expect(page.locator('#training-dummy')).toHaveValue('cpu');
  await expect(arena).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena).toHaveAttribute('data-opponent-character', 'officer');
  await expect(page.locator('.worker-hud strong')).toHaveText(/участковый/i);
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  expect(await moment(page)).toEqual(saved);
  await page.clock.runFor(1000);
  expect(await moment(page)).toEqual(saved);

  // A contact edit that keeps the recorded digest names a different profile. The live moment stays.
  const mismatched = JSON.parse(await readFile(path, 'utf8')) as {
    profile: { moves: { jab: { cels: Array<{ hit: Array<{ left: number; right: number }> }> } } };
  };
  const cel = mismatched.profile.moves.jab.cels.find(entry => entry.hit.length > 0);
  if (!cel) throw new Error('the jab profile has no contact cel');
  cel.hit[0]!.left += 1;
  if (cel.hit[0]!.left >= cel.hit[0]!.right) throw new Error('the shifted hit box collapsed');
  const mismatchedProfile = info.outputPath('mismatched-profile-moment.json');
  await writeFile(mismatchedProfile, JSON.stringify(mismatched));
  await pick(page, mismatchedProfile);
  await expect(page.locator('#training-status')).toContainText('профиль приёмов');
  await page.clock.runFor(500);
  expect(await moment(page)).toEqual(saved);
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'officer');

  // Rejected content: an unregistered id, an unsupported controller pair and every
  // active state the Officer cannot produce refuse whole and leave the session intact.
  type Source = { match: { p2?: unknown; controllers: Record<string, unknown> }; state: { worker: Record<string, unknown> } };
  const source = async () => JSON.parse(await readFile(path, 'utf8')) as Source;
  const alien = await source(); alien.match.p2 = 'bandit';
  const alienFile = info.outputPath('alien-fighter-moment.json'); await writeFile(alienFile, JSON.stringify(alien));
  await pick(page, alienFile);
  await expect(page.locator('#training-status')).toContainText('незарегистрированного бойца "bandit"');
  const human = await source(); human.match.controllers.p2 = 'human';
  const humanFile = info.outputPath('human-p2-moment.json'); await writeFile(humanFile, JSON.stringify(human));
  await pick(page, humanFile);
  await expect(page.locator('#training-status')).toContainText('только состав');
  const impossible: Array<[string, (worker: Record<string, unknown>) => void, RegExp]> = [
    ['dodge', worker => { worker.dodge = .15; }, /нет способности «dodge»/],
  ];
  for (const [name, mutate, expected] of impossible) {
    const file = await source(); mutate(file.state.worker);
    const target = info.outputPath(`officer-${name}-moment.json`); await writeFile(target, JSON.stringify(file));
    await pick(page, target);
    await expect(page.locator('#training-status')).toContainText(expected);
    await page.clock.runFor(500);
    expect(await moment(page)).toEqual(saved);
    await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'officer');
  }
  // The Officer's granted crouch and guard are producible active states (#599): a
  // moment taken inside them restores like any other instead of being refused.
  const guarded = await source(); guarded.state.worker.blocking = true; guarded.state.worker.crouch = true;
  const guardedFile = info.outputPath('officer-guarded-moment.json'); await writeFile(guardedFile, JSON.stringify(guarded));
  await pick(page, guardedFile);
  await expect(page.locator('#training-status')).toHaveText('Момент восстановлен из файла. Выполните шаг или пустите бой.');
  await expect(arena).toHaveAttribute('data-worker-block', 'true');
  await expect(arena).toHaveAttribute('data-opponent-character', 'officer');
  await pick(page, path);
  await expect(page.locator('#training-status')).toHaveText('Момент восстановлен из файла. Выполните шаг или пустите бой.');
  expect(await moment(page)).toEqual(saved);

  // The intro selector follows the imported lineup at the shared reset boundary.
  await page.locator('#pause').click();
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-lineup').click();
  await expect(page.locator('#intro-card')).toBeVisible();
  await expect(page.locator('#lineup-p2')).toHaveValue('officer');
  await expect(page.locator('#lineup-p1')).toHaveValue('boxer');
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-opponent-character', 'officer');
  expect(errors).toEqual([]);
  await page.close();
  if (info.project.name === 'desktop') await page.video()?.saveAs(info.outputPath('officer-moment-restore.webm'));
});

test('moment export and import are available only in an active training fight', async ({ page }) => {  await begin(page); const arena = page.locator('#arena');
  await expect(page.locator('#training-export')).toBeEnabled(); await expect(page.locator('#training-import')).toBeEnabled();
  await page.locator('#pause').click(); await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#training-export')).toBeDisabled(); await expect(page.locator('#training-import')).toBeDisabled();
  await page.locator('#resume').click(); await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#training-export')).toBeEnabled(); await expect(page.locator('#training-import')).toBeEnabled();
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).uncheck(); await page.clock.runFor(1900);
  await expect(arena).toHaveAttribute('data-training', 'false'); await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#training-export')).toBeDisabled(); await expect(page.locator('#training-import')).toBeDisabled();
});

test('a live summon for a fighter without the call is refused and leaves the frozen moment intact (#602)', async ({ page }, info) => {
  test.slow(); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page); const arena = page.locator('#arena');
  await page.locator('#training-freeze').click(); await page.clock.runFor(1000);
  await expect(arena).toHaveAttribute('data-frozen', 'true');
  const downloadPromise = page.waitForEvent('download'); await page.locator('#training-export').click();
  const download = await downloadPromise, path = (await download.path())!;
  const saved = await moment(page);
  type Source = { state: { worker: { x: number }; dogSummon: { active: { player: Record<string, unknown> | null; worker: Record<string, unknown> | null } } } };
  const source = async () => JSON.parse(await readFile(path, 'utf8')) as Source;
  const exported = await source();
  expect(exported.state.dogSummon.active).toEqual({ player: null, worker: null });
  // The repeatable call carries no count (#644).
  expect(exported.state.dogSummon).not.toHaveProperty('calls');

  // The reported file: a committed run owned by the Boxer, whose descriptor grants no call.
  for (const [owner, target, character] of [['player', 'worker', 'boxer'], ['worker', 'player', 'worker']] as const) {
    const forged = await source();
    forged.state.dogSummon.active[owner] = { owner, target, phase: 'run', time: .1, callTime: .34, x: forged.state.worker.x - 100, facing: 1, committed: true, outcome: null };
    const file = info.outputPath(`ungranted-${owner}-summon-moment.json`); await writeFile(file, JSON.stringify(forged));
    await pick(page, file);
    await expect(page.locator('#training-status')).toContainText('нет способности «dogSummon»');
    await expect(page.locator('#training-status')).toContainText(`«${character}»`);
    await page.clock.runFor(500);
    // The refusal adopts nothing: the frozen moment, the lineup and the health stay as they were.
    expect(await moment(page)).toEqual(saved);
    await expect(arena).toHaveAttribute('data-frozen', 'true');
    await expect(arena).toHaveAttribute('data-player-character', 'boxer');
    await expect(arena).toHaveAttribute('data-opponent-character', 'worker');
  }

  // Resuming the untouched moment deals no bite: the refused summon never reached the session.
  await page.locator('#training-freeze').click(); await expect(arena).toHaveAttribute('data-frozen', 'false');
  await page.clock.runFor(3000);
  await expect(page.locator('#worker-hp')).toHaveText(saved.workerHp ?? '');
  expect(errors).toEqual([]);
  await page.close();
});

/** The issue #922 scenario: the Animator against the Boxer on the training stand, walked into the left wall. */
test('a moment exported inside the hidden off-screen jump reopens and resumes the flight', async ({ page }, info) => {
  test.slow(); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1280, height: 1500 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.locator('#lineup-p1').selectOption('animator');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-training', 'true');
  await expect(arena).toHaveAttribute('data-player-character', 'animator');
  // The real walk into the left wall.
  await page.keyboard.down('a');
  for (let i = 0; i < 300 && Number(await attr(page, 'player-x')) > 215.5; i++) await page.clock.runFor(20);
  await page.keyboard.up('a'); await page.clock.runFor(120);
  expect(await attr(page, 'player-x')).toBe('215.0');
  // Held Forward + Heavy commits the off-screen claw jump.
  await page.keyboard.down('d'); await page.clock.runFor(20);
  await page.keyboard.down('k'); await page.clock.runFor(30);
  await page.keyboard.up('k'); await page.keyboard.up('d');
  await expect(arena).toHaveAttribute('data-player-action', 'animatorEdgeReturn');
  // Step into the hidden segment past the world edge and freeze inside it.
  for (let i = 0; i < 30; i++) {
    const time = Number(await attr(page, 'player-action-time'));
    if (time > 0.245 && time < 0.32) break;
    await page.clock.runFor(20);
  }
  const frozenTime = Number(await attr(page, 'player-action-time'));
  expect(frozenTime).toBeGreaterThan(0.23); expect(frozenTime).toBeLessThan(0.33);
  await page.locator('#training-freeze').click();
  await expect(arena).toHaveAttribute('data-frozen', 'true');
  const saved = await moment(page);
  // The hidden hold sits at the world-edge overshoot, not the old 501-unit departure (#930).
  expect(Number(saved['player-x'])).toBeCloseTo(-166, 5);
  // The file leaves the stand and carries the off-world root and the committed plan.
  const downloadPromise = page.waitForEvent('download'); await page.locator('#training-export').click();
  const download = await downloadPromise, path = (await download.path())!;
  expect(await moment(page)).toEqual(saved);
  const exported = JSON.parse(await readFile(path, 'utf8')) as { state: { player: { x: number; action: { kind: string; edge: { d: number; x0: number; landing: number } } } } };
  expect(exported.state.player.action.kind).toBe('animatorEdgeReturn');
  expect(exported.state.player.x).toBeLessThan(0);
  expect(exported.state.player.action.edge.d).toBe(-1);
  // The same file reopens on a fresh stand: the hidden moment comes back digit for digit.
  await reload(page);
  await page.locator('#training-freeze').click(); await page.clock.runFor(1000);
  await expect(arena).toHaveAttribute('data-frozen', 'true');
  const before = await moment(page);
  expect(before).not.toEqual(saved);
  await pick(page, path);
  await expect(page.locator('#training-status')).toHaveText('Момент восстановлен из файла. Выполните шаг или пустите бой.');
  expect(await moment(page)).toEqual(saved);
  await expect(arena).toHaveAttribute('data-player-character', 'animator');
  await expect(arena).toHaveAttribute('data-opponent-character', 'boxer');
  // The restored flight resumes through the wrap, the reentry strike, the touchdown and the recovery.
  await step(page, 170);
  const resumed = await moment(page);
  expect(resumed['player-action']).toBe('');
  expect(Math.abs(Number(resumed['player-x']) - exported.state.player.action.edge.landing)).toBeLessThanOrEqual(0.5);
  expect(resumed.workerHp).toBe('180 / 200');
  expect(errors).toEqual([]);
  await page.close();
});
