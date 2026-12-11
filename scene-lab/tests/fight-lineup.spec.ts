import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

// The standalone stand's roster selector (#511): any registered pair launches
// through the shared FightApp boundary — the Officer in either seat, a mirror
// — with the shipped matchup untouched as the initial default.
const origin = harness.previewBase;

async function load(page: Page, options: { failOfficerArt?: boolean } = {}): Promise<void> {
  if (options.failOfficerArt) await page.route('**/art/fight/officer-0.webp', route => route.abort());
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'warmup', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-10T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-10T10:00:00Z'));
}

const arena = (page: Page) => page.locator('#arena');

test('the intro selector launches the Officer in seat two with his real labels, drawing and pause/retry route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page);

  // The shipped matchup keeps the single-game name; the selector is reachable inside the intro card.
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой с Рабочим.');
  const intro = page.locator('#intro-card');
  await expect(page.locator('#lineup-p1')).toBeVisible();
  await expect(page.locator('#lineup-p2')).toBeVisible();
  const introBox = (await intro.boundingBox())!, p2Box = (await page.locator('#lineup-p2').boundingBox())!;
  expect(p2Box.y).toBeGreaterThanOrEqual(introBox.y);
  expect(p2Box.y + p2Box.height).toBeLessThanOrEqual(introBox.y + introBox.height);

  // A real select of the Officer rewrites the seat labels and the arena name before the launch.
  await page.locator('#lineup-p2').selectOption('officer');
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой: Боксёр против Участкового.');
  await expect(page.locator('.worker-hud strong')).toHaveText('УЧАСТКОВЫЙ');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Участкового');
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  // The idle-fallback fighter draws his declared clip per seat, keyed by the occupant:
  // the pose is always a real officer drawing, the idle cel or a live walk cel.
  await expect.poll(async () => arena(page).getAttribute('data-worker-pose')).not.toBe('');
  const pose = Number(await arena(page).getAttribute('data-worker-pose'));
  expect(pose).toBeGreaterThanOrEqual(0);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('lineup-officer-p2.png') });

  // Pause, resume and the retry keep the selected lineup.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('r');
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');

  // Reselect from the stand: the pause card lands on the intro selector again.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-lineup').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(page.locator('#lineup-p2')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the lineup option labels re-translate when the language flips in both directions', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page);

  // Different fighters in the two seats before any switch.
  await page.locator('#lineup-p1').selectOption('officer');
  await page.locator('#lineup-p2').selectOption('worker');
  const p1 = page.locator('#lineup-p1');
  const p2 = page.locator('#lineup-p2');
  await expect(p1.locator('option[value="boxer"]')).toHaveText('БОКСЁР');
  await expect(p2.locator('option[value="officer"]')).toHaveText('УЧАСТКОВЫЙ');

  // RU → EN: every option label re-resolves in both selectors, the seats stay.
  await page.locator('#fight-lang-en').click();
  for (const seat of [p1, p2]) {
    await expect(seat.locator('option[value="boxer"]')).toHaveText('BOXER');
    await expect(seat.locator('option[value="worker"]')).toHaveText('WORKER');
    await expect(seat.locator('option[value="officer"]')).toHaveText('OFFICER');
  }
  await expect(p1).toHaveValue('officer');
  await expect(p2).toHaveValue('worker');

  // The launch keeps the intended fighters.
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');

  // EN → RU without reloading: labels flip back, the seats and restart keep the same pair.
  await page.locator('#fight-lang-ru').click();
  await expect(p1.locator('option[value="boxer"]')).toHaveText('БОКСЁР');
  await expect(p1.locator('option[value="worker"]')).toHaveText('РАБОЧИЙ');
  await expect(p1.locator('option[value="officer"]')).toHaveText('УЧАСТКОВЫЙ');
  await expect(p2.locator('option[value="worker"]')).toHaveText('РАБОЧИЙ');
  await expect(p1).toHaveValue('officer');
  await expect(p2).toHaveValue('worker');
  await page.keyboard.press('r');
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  expect(errors).toEqual([]);
});

test('a mirror lineup launches both seats of one fighter with seat-marked labels', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await page.locator('#lineup-p1').selectOption('worker');
  await page.locator('#lineup-p2').selectOption('worker');
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой: P1 · Рабочий против Рабочего.');
  await expect(page.locator('#player-health')).toHaveAttribute('aria-label', 'Здоровье P1 Рабочего');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье P2 Рабочего');
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'worker');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  // The human worker walks his own cycle from the p1 seat; the CPU twin closes
  // in from the right, so the readable direction is away from it.
  const startX = await number(page, 'player-x');
  await page.keyboard.down('a'); await page.clock.runFor(400); await page.keyboard.up('a');
  expect(await number(page, 'player-x')).toBeLessThan(startX);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('lineup-mirror-worker.png') });
  // The touch panel follows the seated fighter: the Boxer-only controls leave,
  // and the worker macros stay reachable inside the opened moves details.
  await expect(page.locator('button[data-input="up"]')).toBeHidden();
  await expect(page.locator('button[data-input="crouchKick"]')).toBeHidden();
  await page.locator('details.extra-moves summary').click();
  await expect(page.locator('button[data-input="thrust"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the Officer launches in seat one: labels, walk and the controls his descriptor grants', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await page.locator('#lineup-p1').selectOption('officer');
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой: Участковый против Рабочего.');
  await expect(page.locator('.player-hud strong')).toHaveText('УЧАСТКОВЫЙ');
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect.poll(async () => arena(page).getAttribute('data-player-pose')).not.toBe('');
  // The seat-one Officer walks on his declared clip; every attack input stays inert.
  const startX = await number(page, 'player-x');
  await page.keyboard.down('d'); await page.clock.runFor(500); await page.keyboard.up('d');
  expect(await number(page, 'player-x')).toBeGreaterThan(startX);
  await expect.poll(async () => arena(page).getAttribute('data-player-walk-cel')).not.toBe('');
  await page.keyboard.down('j'); await page.clock.runFor(200); await page.keyboard.up('j');
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('lineup-officer-p1.png') });
  expect(errors).toEqual([]);
});

test('a failed asset load names the art and recovers through the same start button', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'network route with load evidence');
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'warmup', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  // The route is armed before navigation, so the app's own first load fails.
  await page.route('**/art/fight/officer-0.webp', route => route.abort());
  await page.clock.install({ time: new Date('2026-12-10T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await page.locator('#lineup-p2').selectOption('officer');
  await expect(page.locator('#start')).toHaveText('ПОВТОРИТЬ ЗАГРУЗКУ', { timeout: 20_000 });
  await expect(page.locator('#load-status')).toContainText('officer-0.webp');
  await page.unroute('**/art/fight/officer-0.webp');
  await page.locator('#start').click();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-10T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
});

test('returning to the default pair restores the authored labels a previous lineup had left', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page);

  // Officer versus Worker runs and rewrites every seat label first (#538).
  await page.locator('#lineup-p1').selectOption('officer');
  await page.locator('#lineup-p2').selectOption('worker');
  await expect(page.locator('.player-hud strong')).toHaveText('УЧАСТКОВЫЙ');
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // Pause, Change Lineup, back to Boxer and launch: the stand names the
  // default pair again without a reload — the shipped wording, not the
  // matchup template, and no seat params a previous lineup had left.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-lineup').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await page.locator('#lineup-p1').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой с Рабочим.');
  await expect(arena(page)).toHaveAttribute('data-i18n-aria', 'hud:aria.arena');
  await expect(arena(page)).not.toHaveAttribute('data-i18n-params');
  await expect(page.locator('.player-hud strong')).toHaveText('БОКСЁР');
  await expect(page.locator('.worker-hud strong')).toHaveText('РАБОЧИЙ');
  await expect(page.locator('#player-health')).toHaveAttribute('aria-label', 'Здоровье Боксёра');
  await expect(page.locator('#player-health')).not.toHaveAttribute('data-i18n-params');
  await expect(page.locator('#player-guard')).toHaveAttribute('aria-label', 'Защита Боксёра');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Рабочего');
  await expect(page.locator('#worker-guard')).toHaveAttribute('aria-label', 'Защита Рабочего');
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой с Рабочим.');

  // A retry and a language flip keep the same authored wording.
  await page.keyboard.press('r');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой с Рабочим.');
  await expect(page.locator('.player-hud strong')).toHaveText('БОКСЁР');
  await expect(page.locator('#player-health')).toHaveAttribute('aria-label', 'Здоровье Боксёра');
  await page.locator('#fight-lang-en').click();
  await expect(arena(page)).toHaveAttribute('aria-label', 'Fight against the Worker.');
  await expect(page.locator('.player-hud strong')).toHaveText('BOXER');
  await expect(page.locator('#player-health')).toHaveAttribute('aria-label', 'Boxer health');
  await expect(page.locator('#worker-guard')).toHaveAttribute('aria-label', 'Worker guard');
  expect(errors).toEqual([]);
});

test('returning from a mirror to the default pair removes the stale seat marks', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page);

  // The mirror marks both seats and the bars carry the P1/P2 params.
  await page.locator('#lineup-p1').selectOption('worker');
  await page.locator('#lineup-p2').selectOption('worker');
  await expect(page.locator('#player-health')).toHaveAttribute('aria-label', 'Здоровье P1 Рабочего');
  await expect(page.locator('#player-health')).toHaveAttribute('data-i18n-params', '{"seat":"P1"}');
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // Back to the shipped matchup from the pause card: the marks leave the bars
  // and the canvas, and the default pair keeps its own single-word labels.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-lineup').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await page.locator('#lineup-p1').selectOption('boxer');
  await page.locator('#lineup-p2').selectOption('worker');
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой с Рабочим.');
  await expect(arena(page)).not.toHaveAttribute('data-i18n-params');
  await expect(page.locator('.player-hud strong')).toHaveText('БОКСЁР');
  await expect(page.locator('.worker-hud strong')).toHaveText('РАБОЧИЙ');
  await expect(page.locator('#player-health')).toHaveAttribute('aria-label', 'Здоровье Боксёра');
  await expect(page.locator('#player-health')).not.toHaveAttribute('data-i18n-params');
  await expect(page.locator('#player-guard')).toHaveAttribute('aria-label', 'Защита Боксёра');
  await expect(page.locator('#player-guard')).not.toHaveAttribute('data-i18n-params');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Рабочего');
  await expect(page.locator('#worker-health')).not.toHaveAttribute('data-i18n-params');
  await expect(page.locator('#worker-guard')).toHaveAttribute('aria-label', 'Защита Рабочего');
  await expect(page.locator('#worker-guard')).not.toHaveAttribute('data-i18n-params');
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой с Рабочим.');
  expect(errors).toEqual([]);
});

async function number(page: Page, key: string): Promise<number> {
  return Number(await arena(page).getAttribute(`data-${key}`));
}
