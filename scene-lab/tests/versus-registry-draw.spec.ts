import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The host-registry draw acceptance (#633): the real versus fight host mounts a
 * custom registry with a scoreless human and a jab-only Officer-policy CPU.
 * Both seats are unknown to the built-in registry, so the tied round only
 * resolves the match 0:0 when every reducer dispatch keeps the host's
 * descriptors. Before the fix the fade threw UnknownFighterError and the draw
 * board never opened.
 */
const versusUrl = harness.devUrl('/tests/fixtures/proof-versus.html');

/** Runs the paused fake clock until the probe answers true. */
async function runClockUntil(page: Page, probe: () => Promise<boolean>, limit: number, stepMs = 250): Promise<boolean> {
  for (let i = 0; i < limit && !(await probe()); i++) await page.clock.runFor(stepMs);
  return probe();
}

test('a custom scoreless pair opens the 0–0 draw board, rematches and exits', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the versus host is driven on the desktop viewport');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 670 });
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${versusUrl}?tied=1&renderScale=0.25`);

  const arena = page.locator('#arena');
  const fight = page.locator('.versus-fight');
  await expect(arena).toBeVisible({ timeout: 30_000 });
  // The art finishes while the fake clock still flows; freeze it on the live
  // round so the 90-second clock only advances through runFor below.
  await expect.poll(() => arena.getAttribute('data-phase'), { timeout: 30_000 }).toBe('fighting');
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));

  // The host's own observables show the custom pair and the CPU seat.
  await expect(arena).toHaveAttribute('data-player-character', 'spectator');
  await expect(arena).toHaveAttribute('data-worker-character', 'jabber');
  await expect(fight).toHaveAttribute('data-p2-controller', 'ai');
  await expect(fight).toHaveAttribute('data-p2-device', '');

  /** A full fixed-step round: both seats idle into the round clock, then the fade resolves the tie. */
  async function runToDraw(): Promise<void> {
    await runClockUntil(page, async () => (await arena.getAttribute('data-phase')) === 'ending', 400);
    await expect(arena).toHaveAttribute('data-phase', 'ending');
    await runClockUntil(page, async () => (await fight.getAttribute('data-versus-phase')) === 'result', 60);
    await expect(fight).toHaveAttribute('data-versus-phase', 'result');
    await expect(page.locator('#versus-result')).toBeVisible();
    await expect(page.locator('#versus-result-title')).toHaveText('Ничья');
    await expect(page.locator('#versus-result-score')).toHaveText('0 : 0');
    await expect(page.locator('#versus-score')).toHaveText('0–0');
  }

  // The fade resolves the tied match on the draw board without a page error.
  await runToDraw();
  expect(errors, 'the fade reports the tie instead of throwing').toEqual([]);
  await page.screenshot({ path: info.outputPath('versus-custom-draw-0-0.png') });

  // The rematch starts the same custom matchup with the CPU seat intact, and
  // its own tied round resolves through the host registry again.
  await page.locator('#versus-rematch').click();
  await expect(fight).toHaveAttribute('data-versus-phase', 'round');
  await expect(fight).toHaveAttribute('data-launch', '2');
  await expect(fight).toHaveAttribute('data-p2-controller', 'ai');
  await expect(fight).toHaveAttribute('data-p2-device', '');
  await expect(arena).toHaveAttribute('data-player-character', 'spectator');
  await expect(arena).toHaveAttribute('data-worker-character', 'jabber');
  await runClockUntil(page, async () => (await arena.getAttribute('data-phase')) === 'fighting', 40);
  await runToDraw();
  expect(errors, 'the rematch round reports its tie instead of throwing').toEqual([]);

  // The result board's exit answer works and reports back to the host.
  await page.locator('#versus-result-quit').click();
  await expect(page.locator('#host-log')).toContainText('quit');
  expect(errors, 'no page error on the whole route').toEqual([]);
});
