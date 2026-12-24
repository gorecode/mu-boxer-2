import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The passive story dummy on the real fight renderer (#791): the stand stages
 * the explicit identity through its roster selector, the approved rest and
 * taking-hit drawings answer the ordinary contacts, the shared fall renders a
 * readable grounded KO on both facings, the public pickers keep their existing
 * choices and the loader failure keeps its named recovery route. The evidence
 * is the real Canvas, reviewed by eye from the saved shots.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-860');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-10T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-10T10:00:00Z'));
}

/** Launches and waits for the live fight. */
async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** Holds a walk key and advances the clock until the bodies stand `stop` apart. */
async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 60 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

/** The walk key that closes on the dummy from the Boxer's current side. */
async function approachKey(page: Page): Promise<string> {
  return Number(await attr(page, 'worker-x')) > Number(await attr(page, 'player-x')) ? 'd' : 'a';
}

/** Advances the clock until the attribute carries `value` (or the budget ends). */
async function poseBecomes(page: Page, value: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, 'worker-pose') === value) return true;
    await page.clock.runFor(30);
  }
  return await attr(page, 'worker-pose') === value;
}

test.beforeAll(() => mkdirSync(shots, { recursive: true }));

test('the dummy stages with its own labels, rest pose, taking-hit pose and the recovery back to idle', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'story-dummy' });

  // The stand's roster selector keeps the explicit identity reachable (#791):
  // the labels, health and accessible names resolve through the descriptor.
  await expect(page.locator('#lineup-p2').locator('option[value="story-dummy"]')).toHaveCount(1);
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой: Боксёр против Манекена.');
  await expect(page.locator('.worker-hud strong')).toHaveText('МАНЕКЕН');
  await expect(page.locator('#worker-hp')).toHaveText('90 / 90');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Манекена');
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  await expect(arena(page)).toHaveAttribute('data-worker-pose', '0');
  const idleX = Number(await attr(page, 'worker-x'));
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'dummy-idle-p2-1366x768-ru.png') });

  // An ordinary jab lands: health moves on the dedicated taking-hit drawing.
  await walkTo(page, 205, 'd');
  await page.keyboard.press('KeyJ');
  expect(await poseBecomes(page, '1'), 'the taking-hit drawing answers the contact').toBe(true);
  await expect(page.locator('#worker-hp')).not.toHaveText('90 / 90');
  await expect(arena(page)).toHaveAttribute('data-worker-reaction', 'light');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'dummy-hurt-p2-1366x768-ru.png') });

  // The pushed body moved without any authored command of its own: the hitstop
  // thaw releases the shared knockback.
  await page.clock.runFor(120);
  expect(Number(await attr(page, 'worker-x'))).toBeGreaterThan(idleX);
  expect(await attr(page, 'worker-action')).toBe('');
  // The reaction clears back into the rest pose on the same ground line.
  expect(await poseBecomes(page, '0'), 'the dummy returns to its rest pose').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'dummy-recovery-p2-1366x768-ru.png') });

  // Pause and resume keep the same staged pair.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('r');
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  expect(errors).toEqual([]);
});

test('the dash crossing flips the drawn facing and the KO reaches the shared grounded result', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'story-dummy' });
  await launch(page);

  // The Boxer's dash past the dummy swaps the sides: the passive engine update
  // mirrors the dummy so the same two approved drawings answer on this facing.
  await walkTo(page, 320, 'd');
  await page.keyboard.down('d');
  await page.keyboard.press('KeyU');
  await page.keyboard.up('d');
  await page.clock.runFor(700);
  expect(await attr(page, 'worker-facing')).toBe('1');
  await walkTo(page, 205, await approachKey(page));
  await page.keyboard.press('KeyJ');
  expect(await poseBecomes(page, '1'), 'the mirrored facing takes the same taking-hit drawing').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'dummy-hurt-mirrored-1366x768-ru.png') });
  expect(await poseBecomes(page, '0'), 'the mirrored reaction clears').toBe(true);

  // A few ordinary heavies take the dummy through the shared ending; the
  // authored falling cel answers the KO launch and the grounded cel holds
  // before the fade. The chase key follows the sides the crossing produced.
  for (let round = 0; round < 14 && await attr(page, 'phase') === 'fighting'; round++) {
    await walkTo(page, 205, await approachKey(page));
    await page.keyboard.press('KeyK');
    for (let step = 0; step < 30 && await attr(page, 'phase') === 'fighting'; step++) await page.clock.runFor(30);
  }
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  expect(await poseBecomes(page, '2'), 'the lethal hit opens on the authored falling cel').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'dummy-fall-mirrored-stand-1366x768-ru.png') });
  expect(await poseBecomes(page, '3'), 'the landing settles on the authored grounded cel').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'dummy-grounded-ko-mirrored-1366x768-ru.png') });
  for (let i = 0; i < 60 && await attr(page, 'phase') !== 'win'; i++) await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(page.locator('#worker-hp')).toHaveText('0 / 90');
  expect(errors).toEqual([]);
});

test('the public versus select keeps its seven fighter cards and offers no dummy', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard roster route');
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.goto(`${origin}/game.html?versusSelect=1&lang=ru`);
  await expect(page.locator('#versus-select')).toBeVisible();
  const cards = page.locator('.versus-select-card');
  await expect(cards, 'the public versus roster offers the released Bandit and Angelika').toHaveCount(7);
  await expect(page.locator('#versus-card-story-dummy')).toHaveCount(0);
  for (const id of ['boxer', 'worker', 'officer', 'animator', 'slider', 'bandit', 'angelika']) {
    await expect(page.locator(`#versus-card-${id}`)).toHaveCount(1);
  }
});

test('the public practice picker keeps its existing choices and offers no dummy', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop staging route');
  test.setTimeout(60_000);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.goto(`${origin}/practice.html`);
  const arenaEl = page.locator('#arena');
  await expect(arenaEl).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  for (let i = 0; i < 300 && (await arenaEl.getAttribute('data-phase')) !== 'fighting'; i++) await page.waitForTimeout(20);
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-pause-picker')).toBeVisible();
  await page.locator('#practice-pause-picker button[data-practice-mode="free"]').click();
  await expect(arenaEl).toHaveAttribute('data-practice-mode', 'free', { timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-free-setup')).toBeVisible();
  const players = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLButtonElement>('#practice-free-setup [data-player]')].map(button => button.dataset.player ?? ''));
  expect(players, 'the free-practice picker offers the released Angelika and Bandit').toEqual(['boxer', 'worker', 'officer', 'animator', 'slider', 'bandit', 'angelika']);
});

async function expectRefusedDrawing(page: Page, refused: string): Promise<void> {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.route(`**/art/fight/${refused}`, route => route.abort());
  await page.clock.install({ time: new Date('2026-12-10T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  // The loader refuses the batch: the note names the failure and the start
  // button becomes the reload instead of a half-loaded fight.
  await expect(page.locator('#load-status')).toBeVisible();
  await expect(page.locator('#load-status')).not.toHaveText('');
  await expect(page.locator('#start')).toBeEnabled();
  expect(errors, `${refused}: the load failure never becomes a page error`).toEqual([]);
  // The retry without the refusal loads the fight.
  await page.unroute(`**/art/fight/${refused}`);
  await page.locator('#start').click();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
}

test('a refused dummy drawing keeps the named load failure and its retry route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(90_000);
  await expectRefusedDrawing(page, 'story-dummy-0.webp');
});

test('a refused falling cel keeps the same named load failure and retry route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(90_000);
  await expectRefusedDrawing(page, 'story-dummy-2.webp');
});

test('a refused grounded cel keeps the same named load failure and retry route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(90_000);
  await expectRefusedDrawing(page, 'story-dummy-3.webp');
});
