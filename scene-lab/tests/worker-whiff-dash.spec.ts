import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createFight } from '../src/fight/model.ts';
import { serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

// #500: the metered close-band escape keeps the previous poll's window. The audit moment is
// built by the model, imported into Training and stepped once in the installed Chrome, the
// same route the issue recorded.
test.setTimeout(60_000);

const REDUCED = '?renderScale=0.25';

async function begin(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-10T09:00:00Z') });
  await page.goto(`./fight.html${REDUCED}`); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-10T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-training', 'true');
}

async function pick(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(path);
}

const attr = async (page: Page, key: string): Promise<string> => (await page.locator('#arena').getAttribute(`data-${key}`)) ?? '';

/**
 * The audit geometry: a 250 px gap inside the close band, a contactless heavy at `heavyTime`,
 * the poll stored from that step, the meter filled by an earlier confirmed contact and the
 * defend window already over. A legal escape stores the poll inside the recovery phase.
 */
function auditMoment(heavyTime: number, observedRecovering: boolean): string {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.time = 1;
  s.player.x = 1000; s.worker.x = 1250;
  s.player.facing = 1; s.worker.facing = -1;
  s.player.action = { kind: 'heavy', time: heavyTime, connected: false, exec: 1 };
  s.actionSeq = 1;
  s.aiWait = .5;
  s.brain.history = [{ kind: 'jab', level: 'high', strike: 0, application: 1, exec: 1 }];
  s.brain.hitSeq = 1;
  Object.assign(s.brain, {
    timer: 0, decisions: 1, defendUntil: 1, recovering: observedRecovering,
    observedAttack: 'heavy', observedOutcome: null, observedExec: 1, observedDistance: 250,
    dash: { clamp: 3, intent: false },
  });
  return serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
}

test('a restored windup moment stays idle through live recovery; a legal poll still escapes (#500)', async ({ page }, info) => {
  await begin(page);
  const stalePath = info.outputPath('close-dash-windup.json');
  await writeFile(stalePath, auditMoment(.366, false));
  await pick(page, stalePath);
  await expect(page.locator('#training-status')).toContainText('Момент восстановлен из файла');
  await expect(page.locator('#training-step')).toBeEnabled();
  expect(await attr(page, 'worker-dash')).toBe(''); expect(await attr(page, 'worker-dash-cooldown')).toBe('0.00');
  // One real Step: the heavy enters live recovery, but the poll saw its windup, so the
  // metered escape keeps the old window and spends nothing.
  await page.locator('#training-step').click();
  expect(await attr(page, 'player-action')).toBe('heavy');
  expect(Number(await attr(page, 'player-action-time'))).toBeGreaterThan(.37);
  expect(await attr(page, 'worker-dash')).toBe('');
  expect(await attr(page, 'worker-dash-cooldown')).toBe('0.00');
  // The legal case: the poll itself saw the recovery, so the same step starts the dash.
  const legalPath = info.outputPath('close-dash-recovery.json');
  await writeFile(legalPath, auditMoment(.4, true));
  await pick(page, legalPath);
  await expect(page.locator('#training-status')).toContainText('Момент восстановлен из файла');
  await expect(page.locator('#training-step')).toBeEnabled();
  await page.locator('#training-step').click();
  expect(await attr(page, 'worker-dash')).toBe('startup@0.000');
  expect(await attr(page, 'worker-dash-cooldown')).toBe('1.00');
});
