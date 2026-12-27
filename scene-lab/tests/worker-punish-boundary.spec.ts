import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createFight } from '../src/fight/model.ts';
import { moves } from '../src/fight/moves.ts';
import { recordOpponentHit } from '../src/fight/hit-memory.ts';
import { serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';

/**
 * The prepared counter's boundary against the observed whiff (#438), confirmed in the real
 * build the way the issue reproduced it: a moment file carries the armed memory, a contactless
 * recovering jab 315px away (its recovery ends at .34s) and a busy Worker; the frozen fight is
 * stepped one 1/120s tick at a time with the training button. On the last live recovery step
 * (progress .333333, remaining life below one tick) the Worker must start the poke and spend
 * the window — the step the pre-#438 deadline dropped; on the first tick after the execution
 * has ended he must keep the window, hold the stance and leave the old whiff unanswered.
 * The asserted sequence is read through data attributes only, so the file runs on the
 * reduced raster.
 */
const REDUCED = '?renderScale=0.25';
const dt = STEP_SECONDS;
const attr = async (page: Page, key: string): Promise<string> => await page.locator('#arena').getAttribute(`data-${key}`) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key) || NaN);

/**
 * The issue's one situation as an importable moment: two confirmed jab applications arm the
 * memory, the player's jab is contactless at progress 34/120, the Worker is busy with a poke
 * whose remaining life keeps him busy until exactly `agencyStep` ticks from the import, and
 * the brain polls on the first tick. Nothing contacts at any tick: the jab is already past its
 * strike and the busy poke is past its own, so the clocks stay in lockstep.
 */
function boundaryMoment(agencyStep: number): string {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.player.x = 585; s.worker.x = 900; s.player.facing = 1; s.worker.facing = -1; s.aiWait = 0;
  recordOpponentHit(s, 'jab', 'mid', 0, 1);
  recordOpponentHit(s, 'jab', 'mid', 0, 2);
  s.player.action = { kind: 'jab', time: 34 * dt, connected: false }; // the poll at tick 1 reads 35/120
  s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + moves.poke.recovery - agencyStep * dt + 1e-9, connected: false };
  s.brain.timer = 0;
  return serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
}

/**
 * The heavy edition of the same boundary (#442), carrying the audited moment's own
 * accumulated clocks: two confirmed heavy hits, the contactless whiff at progress
 * 0.6000000000000003 300px away, the sim clock at 1.7583333333333295 and a busy Worker
 * until `agencyStep`. The separately accumulated s.time and action sums arm a deadline
 * that sits 4e-14 ahead of the clock on the whiff's completion step (its .65s end) — the
 * situation the old deadline punished. Stepped with real button presses: while the whiff
 * is unfinished the Worker answers the moment he is free, and on the completion step the
 * window closes with the fight's own cleanup — no fresh poke, the stance kept.
 */
/**
 * The #769 edition: the same layout at fight time 5s with the heavy exactly at 0.6s.
 * Six steps later the session still holds that heavy at 0.6499999999999998s, below its
 * 0.65s end, while the accumulated deadline has drifted behind the clock.
 */
function driftedHeavyMoment(agencyStep: number): string {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.player.x = 600; s.worker.x = 900; s.player.facing = 1; s.worker.facing = -1; s.aiWait = 0;
  s.time = 5;
  recordOpponentHit(s, 'heavy', 'mid', 0, 1);
  recordOpponentHit(s, 'heavy', 'mid', 0, 2);
  s.player.action = { kind: 'heavy', time: 0.6, connected: false };
  s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + moves.poke.recovery - agencyStep * dt + 1e-9, connected: false };
  s.brain.timer = 0;
  return serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
}

/**
 * The #773 moment: the same 300px heavy layout, with execution ids 1–4 written on the
 * hits and the live actions, and an armed observation of execution 5. `actionSeq` is
 * omitted or set explicitly so the codec's high-water mark is what the file claims.
 */
function observedHeavyMoment(actionSeq: number | undefined): string {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.player.x = 600; s.worker.x = 900; s.player.facing = 1; s.worker.facing = -1; s.aiWait = 0;
  s.time = 1.7583333333333295;
  recordOpponentHit(s, 'heavy', 'mid', 0, 1);
  recordOpponentHit(s, 'heavy', 'mid', 0, 2);
  s.player.action = { kind: 'heavy', time: 0.6000000000000003, connected: false, exec: 3 };
  s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + moves.poke.recovery - 6 * dt + 1e-9, connected: false, exec: 4 };
  s.brain.timer = 0.2;
  s.brain.punishUntil = s.time + 0.06;
  s.brain.observedAttack = 'heavy';
  s.brain.observedOutcome = null;
  s.brain.observedExec = 5;
  s.brain.recovering = true;
  const draft = JSON.parse(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })) as { state: { actionSeq?: number } };
  if (actionSeq === undefined) delete draft.state.actionSeq;
  else draft.state.actionSeq = actionSeq;
  return JSON.stringify(draft);
}

function heavyMoment(agencyStep: number): string {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.player.x = 600; s.worker.x = 900; s.player.facing = 1; s.worker.facing = -1; s.aiWait = 0;
  s.time = 1.7583333333333295;
  recordOpponentHit(s, 'heavy', 'mid', 0, 1);
  recordOpponentHit(s, 'heavy', 'mid', 0, 2);
  s.player.action = { kind: 'heavy', time: 0.6000000000000003, connected: false };
  s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + moves.poke.recovery - agencyStep * dt + 1e-9, connected: false };
  s.brain.timer = 0;
  return serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
}

async function begin(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-07T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.clock.pauseAt(new Date('2026-12-07T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'true');
  await page.locator('#training-freeze').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-frozen', 'true');
}

async function importMoment(page: Page, path: string, kind = 'jab'): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(path);
  await expect(page.locator('#training-status')).toContainText('Момент восстановлен из файла.');
  await expect(page.locator('#training-step')).toBeEnabled();
  await expect(page.locator('#arena')).toHaveAttribute('data-worker-prepared', kind);
}

/** Real clicks on the training step button: `times` ticks of 1/120s with idle input. */
async function step(page: Page, times: number): Promise<void> {
  await page.locator('#training-step').evaluate((button: HTMLButtonElement, count) => { for (let i = 0; i < count; i++) button.click(); }, times);
}

test('an imported whiff answers on the last live recovery step: the busy Worker pokes while the jab is unfinished (#438)', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page);
  const path = info.outputPath('punish-last-live-step.json');
  await writeFile(path, boundaryMoment(6));
  await importMoment(page, path);
  // Five ticks: the poll arms the window on the first, the Worker stays busy while the jab
  // recovers towards its .34s end.
  await step(page, 5);
  expect(await attr(page, 'worker-action')).toBe('poke');
  expect(await attr(page, 'player-action')).toBe('jab');
  expect(await num(page, 'worker-action-time')).toBeGreaterThan(.5);
  expect(await num(page, 'player-action-time')).toBeCloseTo(.325, 6);
  expect(await attr(page, 'worker-prepared')).toBe('jab');
  // The sixth tick is the last live recovery step: progress .333333, the busy poke has run
  // out and the counter must start now — a fresh poke while the jab is still unfinished.
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('jab');
  expect(await num(page, 'player-action-time')).toBeCloseTo(40 * dt, 6); // .333333 — the issue's progress
  expect(await attr(page, 'worker-action')).toBe('poke');
  expect(await num(page, 'worker-action-time')).toBeLessThanOrEqual(dt);
  expect(await attr(page, 'worker-prepared')).toBe('');
  expect(errors).toEqual([]);
});

test('an imported whiff stays unanswered on the first tick after its execution has ended (#438)', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page);
  const path = info.outputPath('punish-after-end.json');
  await writeFile(path, boundaryMoment(7));
  await importMoment(page, path);
  // Six ticks: the same armed poll, the Worker still busy.
  await step(page, 6);
  expect(await attr(page, 'player-action')).toBe('jab');
  expect(await attr(page, 'worker-prepared')).toBe('jab');
  // The seventh tick finishes the observed execution: the Worker regains agency on the first
  // step after the end and must keep the window, hold the stance and leave the whiff unpunished.
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'worker-action')).toBe('');
  expect(await attr(page, 'worker-block')).toBe('true');
  expect(await attr(page, 'worker-prepared')).toBe('jab');
  // One more tick changes nothing: the deadline is spent, the next observation owns the answer.
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'worker-action')).toBe('');
  expect(await attr(page, 'worker-block')).toBe('true');
  expect(await attr(page, 'worker-prepared')).toBe('jab');
  expect(errors).toEqual([]);
});

test('an imported heavy whiff keeps the window on its completion step, the drifted deadline notwithstanding (#442)', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page);
  const path = info.outputPath('heavy-completion-step.json');
  await writeFile(path, heavyMoment(6));
  await importMoment(page, path, 'heavy');
  // Five presses: the poll arms the drifted deadline on the first, the busy Worker keeps
  // the window while the whiff recovers towards its .65s end.
  await step(page, 5);
  expect(await attr(page, 'player-action')).toBe('heavy');
  expect(await num(page, 'player-action-time')).toBeCloseTo(.641667, 4);
  expect(await attr(page, 'worker-action')).toBe('poke');
  expect(await attr(page, 'worker-prepared')).toBe('heavy');
  // The sixth press completes the whiff and frees the Worker on the same step: the drifted
  // deadline still sits ahead of the clock, yet the window closes with the fight's own
  // cleanup — no fresh poke, the stance held.
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'worker-action')).toBe('');
  expect(await attr(page, 'worker-prepared')).toBe('heavy');
  // One more press changes nothing: the deadline is spent, the next observation owns the answer.
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'worker-action')).toBe('');
  expect(await attr(page, 'worker-prepared')).toBe('heavy');
  expect(errors).toEqual([]);
});

test('an imported heavy whiff answers on the last live recovery step: the freed Worker pokes while it is unfinished (#442)', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page);
  const path = info.outputPath('heavy-last-live-step.json');
  await writeFile(path, heavyMoment(5));
  await importMoment(page, path, 'heavy');
  // Four presses: the same armed poll, the Worker still busy.
  await step(page, 4);
  expect(await attr(page, 'player-action')).toBe('heavy');
  expect(await attr(page, 'worker-action')).toBe('poke');
  expect(await attr(page, 'worker-prepared')).toBe('heavy');
  // The fifth press frees the Worker one step before the whiff's .65s end: progress
  // .641667 with under a tick of life — the counter must start now and spend the window.
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('heavy');
  expect(await num(page, 'player-action-time')).toBeCloseTo(.641667, 4);
  expect(await attr(page, 'worker-action')).toBe('poke');
  expect(await num(page, 'worker-action-time')).toBeLessThanOrEqual(dt);
  expect(await attr(page, 'worker-prepared')).toBe('');
  expect(errors).toEqual([]);
});

test('an imported 5s heavy answers on step six while it is still live, and the cleanup step keeps the defense (#769)', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page);
  const path = info.outputPath('heavy-drifted-live-step.json');
  await writeFile(path, driftedHeavyMoment(6));
  await importMoment(page, path, 'heavy');
  // Five real Step presses: the heavy is still the observed recovery and the Worker is still busy.
  for (let i = 0; i < 5; i++) await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('heavy');
  expect(await attr(page, 'player-cel')).toBe('recovery');
  expect(await attr(page, 'worker-action')).toBe('poke');
  expect(await num(page, 'worker-action-time')).toBeGreaterThan(dt);
  expect(await attr(page, 'worker-prepared')).toBe('heavy');
  // The sixth press is the last live recovery step: the heavy is still below its .65s end,
  // the Worker starts a fresh poke and the prepared defense is spent.
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('heavy');
  expect(await attr(page, 'player-cel')).toBe('recovery');
  expect(await num(page, 'player-action-time')).toBeCloseTo(0.6499999999999998, 12);
  expect(await attr(page, 'worker-action')).toBe('poke');
  expect(await num(page, 'worker-action-time')).toBeLessThanOrEqual(dt);
  expect(await attr(page, 'worker-prepared')).toBe('');
  expect(errors).toEqual([]);
});

test('an imported 5s heavy keeps the defense when the cleanup step clears it (#769)', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page);
  const path = info.outputPath('heavy-drifted-cleanup.json');
  await writeFile(path, driftedHeavyMoment(7));
  await importMoment(page, path, 'heavy');
  for (let i = 0; i < 6; i++) await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('heavy');
  expect(await attr(page, 'worker-action')).toBe('poke');
  expect(await attr(page, 'worker-prepared')).toBe('heavy');
  // The seventh press clears the heavy and frees the Worker together. The old whiff stays unanswered.
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'worker-action')).toBe('');
  expect(await attr(page, 'worker-prepared')).toBe('heavy');
  expect(errors).toEqual([]);
});

for (const [label, key, kind] of [['heavy', 'KeyK', 'heavy'], ['jab', 'KeyJ', 'jab']] as const) {
  test(`a fresh ${label} pressed on the cleanup step of the imported 5s heavy keeps the prepared defense (#769)`, async ({ page }, info) => {
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    await begin(page);
    const path = info.outputPath(`fresh-${label}-on-drifted-cleanup.json`);
    await writeFile(path, driftedHeavyMoment(7));
    await importMoment(page, path, 'heavy');
    for (let i = 0; i < 6; i++) await page.locator('#training-step').click();
    expect(await attr(page, 'worker-prepared')).toBe('heavy');
    await page.locator('#arena').focus();
    await page.keyboard.press(key);
    await page.locator('#training-step').click();
    expect(await attr(page, 'player-action')).toBe(kind);
    expect(await num(page, 'player-action-time')).toBe(0);
    expect(await attr(page, 'worker-action')).toBe('');
    expect(await attr(page, 'worker-prepared')).toBe('heavy');
    expect(errors).toEqual([]);
  });
}

/**
 * The #446 boundary with the real device path: the sixth press completes the imported whiff,
 * and a real attack key pressed before it starts a fresh execution on that very step. The
 * fresh heavy shares the base command of the observed whiff and the drifted deadline still
 * sits ahead of the clock, so only the identity of the observed execution keeps the prepared
 * defense. A different move on the same step must not spend it either.
 */
test('a counter behind the observed execution is refused, and the retry keeps the defense (#773)', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await begin(page);
  const arena = page.locator('#arena');
  const intact = {
    time: await attr(page, 'time'),
    playerX: await attr(page, 'player-x'),
    workerX: await attr(page, 'worker-x'),
    playerAction: await attr(page, 'player-action'),
    workerAction: await attr(page, 'worker-action'),
    prepared: await attr(page, 'worker-prepared'),
  };
  const low = info.outputPath('observed-exec-counter-low.json');
  await writeFile(low, observedHeavyMoment(4));
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(low);
  await expect(page.locator('#training-status')).toHaveText('Снимок: недопустимое поле «actionSeq».');
  expect(await attr(page, 'time')).toBe(intact.time);
  expect(await attr(page, 'player-x')).toBe(intact.playerX);
  expect(await attr(page, 'worker-x')).toBe(intact.workerX);
  expect(await attr(page, 'player-action')).toBe(intact.playerAction);
  expect(await attr(page, 'worker-action')).toBe(intact.workerAction);
  expect(await attr(page, 'worker-prepared')).toBe(intact.prepared);
  const retry = info.outputPath('observed-exec-counter-retry.json');
  await writeFile(retry, observedHeavyMoment(5));
  await importMoment(page, retry, 'heavy');
  expect(await num(page, 'time')).toBeCloseTo(1.7583333333333295, 10);
  await step(page, 5);
  expect(await attr(page, 'player-action')).toBe('heavy');
  expect(await attr(page, 'worker-action')).toBe('poke');
  expect(await attr(page, 'worker-prepared')).toBe('heavy');
  await arena.focus();
  await page.keyboard.press('KeyK');
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('heavy');
  expect(await num(page, 'player-action-time')).toBe(0);
  expect(await attr(page, 'worker-action')).toBe('');
  expect(await attr(page, 'worker-prepared')).toBe('heavy');
  expect(errors).toEqual([]);
});

for (const [label, key, kind] of [['heavy', 'KeyK', 'heavy'], ['jab', 'KeyJ', 'jab']] as const) {
  test(`a fresh ${label} pressed on the completion step of the imported whiff keeps the prepared defense (#446)`, async ({ page }, info) => {
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    await begin(page);
    const path = info.outputPath(`fresh-${label}-on-completion.json`);
    await writeFile(path, heavyMoment(6));
    await importMoment(page, path, 'heavy');
    await step(page, 5);
    expect(await attr(page, 'player-action')).toBe('heavy');
    expect(await attr(page, 'worker-action')).toBe('poke');
    expect(await attr(page, 'worker-prepared')).toBe('heavy');
    // The real key press, then the completion step: the fresh execution starts at time zero on
    // the step the old whiff ends, and the Worker must keep the stance instead of answering.
    await page.locator('#arena').focus();
    await page.keyboard.press(key);
    await page.locator('#training-step').click();
    expect(await attr(page, 'player-action')).toBe(kind);
    expect(await num(page, 'player-action-time')).toBe(0);
    expect(await attr(page, 'worker-action')).toBe('');
    expect(await attr(page, 'worker-prepared')).toBe('heavy');
    // One more press: the old whiff stays unanswered, the held stance meets the fresh windup.
    await page.locator('#training-step').click();
    expect(await attr(page, 'worker-action')).toBe('');
    expect(await attr(page, 'worker-prepared')).toBe('heavy');
    expect(errors).toEqual([]);
  });
}
