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

async function begin(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-07T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-07T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'true');
  await page.locator('#training-freeze').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-frozen', 'true');
}

async function importMoment(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(path);
  await expect(page.locator('#training-status')).toContainText('Момент восстановлен из файла.');
  await expect(page.locator('#training-step')).toBeEnabled();
  await expect(page.locator('#arena')).toHaveAttribute('data-worker-prepared', 'jab');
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
