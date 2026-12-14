import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The bound-matchup acceptance (#715): the real Versus host resolves one
 * matchup for the whole match, and the injected fourth/third fighters ride it
 * through the round, HUD, guide, score and rematch. The tied pair is the
 * #633/#580 proof custom registry — both seats are unknown to the built-in
 * registry, so every read must come from the context the match owns.
 */
const versusUrl = harness.devUrl('/tests/fixtures/proof-versus.html');

/** Runs the paused fake clock until the probe answers true. */
async function runClockUntil(page: Page, probe: () => Promise<boolean>, limit: number, stepMs = 250): Promise<boolean> {
  for (let i = 0; i < limit && !(await probe()); i++) await page.clock.runFor(stepMs);
  return probe();
}

test('an injected pair rides one resolved matchup through draw board, HUD, guide, rematch and reselect', async ({ page }, info) => {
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
  await expect.poll(() => arena.getAttribute('data-phase'), { timeout: 30_000 }).toBe('fighting');
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));

  // The resolved matchup owns the seats: the arena and the HUD bars name the
  // injected identities, the CPU seat keeps its controller and no device.
  await expect(arena).toHaveAttribute('data-player-character', 'spectator');
  await expect(arena).toHaveAttribute('data-worker-character', 'jabber');
  await expect(fight).toHaveAttribute('data-p2-controller', 'ai');
  await expect(fight).toHaveAttribute('data-p2-device', '');
  await expect(page.locator('.player-hud strong')).toHaveText('P1 Зритель');
  await expect(page.locator('.worker-hud strong')).toHaveText('P2 Джеббер');

  // The pause guide reads the live matchup: the seat switch names each seated
  // fighter, and both repertoires resolve through the injected registry — an
  // empty grant list keeps a valid empty guide instead of borrowed rows.
  await page.locator('#pause').click();
  await page.locator('#pause-guide').click();
  await expect(page.locator('#versus-guide-name')).toHaveText('Зритель');
  await expect(page.locator('#versus-guide-p1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#versus-guide-list li')).toHaveCount(0);
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-name')).toHaveText('Джеббер');
  await expect(page.locator('#versus-guide-p2')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#versus-guide-list li')).toHaveCount(0);
  await page.locator('#versus-guide-back').click();
  await page.locator('#resume').click();
  await expect(page.locator('#pause-card')).toBeHidden();

  // The tied round runs out on the live matchup: the fade reports through the
  // current launch identity, the 0–0 draw board opens without a page error.
  await runClockUntil(page, async () => (await arena.getAttribute('data-phase')) === 'ending', 400);
  await expect(arena).toHaveAttribute('data-phase', 'ending');
  await runClockUntil(page, async () => (await fight.getAttribute('data-versus-phase')) === 'result', 60);
  await expect(fight).toHaveAttribute('data-versus-phase', 'result');
  await expect(page.locator('#versus-result')).toBeVisible();
  await expect(page.locator('#versus-result-title')).toHaveText('Ничья');
  await expect(page.locator('#versus-result-score')).toHaveText('0 : 0');
  expect(errors, 'the fade reports the tie instead of throwing').toEqual([]);

  // The rematch keeps the same bound matchup: same injected seats, same CPU
  // controller, a fresh launch token — the previous result cannot report again.
  await page.locator('#versus-rematch').click();
  await expect(fight).toHaveAttribute('data-versus-phase', 'round');
  await expect(fight).toHaveAttribute('data-launch', '2');
  await expect(fight).toHaveAttribute('data-p2-controller', 'ai');
  await expect(arena).toHaveAttribute('data-player-character', 'spectator');
  await expect(arena).toHaveAttribute('data-worker-character', 'jabber');
  await expect(page.locator('#versus-score')).toHaveText('0–0');
  await runClockUntil(page, async () => (await arena.getAttribute('data-phase')) === 'fighting', 40);
  await expect(page.locator('#versus-result')).toBeHidden();
  expect(errors, 'the rematch rides the same matchup').toEqual([]);

  // The second tied round resolves on its own fade through the same context.
  await runClockUntil(page, async () => (await arena.getAttribute('data-phase')) === 'ending', 400);
  await runClockUntil(page, async () => (await fight.getAttribute('data-versus-phase')) === 'result', 60);
  await expect(page.locator('#versus-result-title')).toHaveText('Ничья');
  expect(errors, 'the rematch round reports its tie instead of throwing').toEqual([]);

  // Reselect hands the match back for a new selection; the production flow
  // opens a fresh host whose entry resolves its own new matchup lineup.
  await page.locator('#versus-reselect').click();
  await expect(page.locator('#host-log')).toContainText('reselect');
  await page.clock.resume();
  await page.goto(`${versusUrl}?p1=jabber&p2=spectator&tied=1&renderScale=0.25`);
  const relaunched = page.locator('#arena');
  await expect(relaunched).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => relaunched.getAttribute('data-phase'), { timeout: 30_000 }).toBe('fighting');
  await expect(relaunched).toHaveAttribute('data-player-character', 'jabber');
  await expect(relaunched).toHaveAttribute('data-worker-character', 'spectator');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  expect(errors, 'the new accepted selection resolves its own lineup').toEqual([]);
});
