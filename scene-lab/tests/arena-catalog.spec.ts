import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { localReplayFixture } from './replay-fixture.ts';

/** Fixture page on the dev server; production courtyard routes on the preview build. */
const proofUrl = harness.devUrl('/tests/fixtures/proof-arena.html');
const origin = harness.previewBase;
const REDUCED = '?renderScale=0.25';
const YARD_PNG = '**/tests/fixtures/art/fixture-yard.png';
const ALLEY_PNG = '**/tests/fixtures/art/fixture-alley.png';

type Pixel = { r: number; g: number; b: number; a: number };
const pixel = (page: Page): Promise<Pixel | null> => page.evaluate(() =>
  (window as unknown as { proofArena: { pixel(x?: number, y?: number): Pixel | null } }).proofArena.pixel(8, 8));
const proofLog = (page: Page): Promise<string> => page.evaluate(() =>
  (window as unknown as { proofArena: { log(): string } }).proofArena.log());

async function expectReachable(page: Page, selector: string): Promise<void> {
  const reachable = await page.locator(selector).evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      top: box.top, left: box.left, width: box.width, height: box.height,
      innerWidth: window.innerWidth, innerHeight: window.innerHeight,
      hit: !!hit && (hit === element || element.contains(hit)),
    };
  });
  expect(reachable.top, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(reachable.left, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(reachable.top + reachable.height, `${selector} bottom`).toBeLessThanOrEqual(reachable.innerHeight + 0.5);
  expect(reachable.left + reachable.width, `${selector} right`).toBeLessThanOrEqual(reachable.innerWidth + 0.5);
  expect(reachable.width).toBeGreaterThan(0);
  expect(reachable.height).toBeGreaterThan(0);
  expect(reachable.hit, `${selector} is not covered`).toBe(true);
}

async function runClockUntil(page: Page, probe: () => Promise<boolean>, limit: number, stepMs = 250): Promise<boolean> {
  for (let i = 0; i < limit && !(await probe()); i++) await page.clock.runFor(stepMs);
  return probe();
}

test('two fixture launches paint their own art, a new launch aborts stale art, and same-stage retry keeps the arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop fixture host');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  const requests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/tests/fixtures/art/')) requests.push(url.split('/').pop() ?? url);
  });

  let releaseYard!: () => void;
  const yardGate = new Promise<void>(resolve => { releaseYard = resolve; });
  let startedYard!: () => void;
  const yardHit = new Promise<void>(resolve => { startedYard = resolve; });
  let yardRequests = 0;
  await page.route(YARD_PNG, async route => {
    yardRequests++;
    if (yardRequests === 1) {
      startedYard();
      await yardGate;
    }
    await route.continue().catch(() => undefined);
  });

  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto(proofUrl);
  await yardHit;
  const arena = page.locator('#arena');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'fixture-yard');
  await expect(arena).toHaveAttribute('data-arena', 'fixture-yard');

  // A new accepted launch while the first plate is pending aborts the stale
  // request and paints only the new location.
  await page.evaluate(() => (window as unknown as {
    proofArena: { launch(mode: string, arena: string): void };
  }).proofArena.launch('story', 'fixture-alley'));
  await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena).toHaveAttribute('data-arena', 'fixture-alley');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'fixture-alley');
  const alleyFirst = await pixel(page);
  expect(alleyFirst, 'first painted frame of the fixture alley').not.toBeNull();
  expect(alleyFirst!.b, 'alley art is blue').toBeGreaterThan(alleyFirst!.r + 40);

  // Releasing the abandoned yard response cannot repaint the active launch.
  releaseYard();
  await page.waitForTimeout(400);
  await expect(arena).toHaveAttribute('data-arena', 'fixture-alley');
  const afterStale = await pixel(page);
  expect(afterStale!.b, 'the stale yard plate never repainted').toBeGreaterThan(afterStale!.r + 40);
  expect(requests.filter(name => name.includes('arena-thumb')), 'thumbnail is not loaded for the fight').toEqual([]);
  expect(requests.filter(name => name === 'fixture-yard.png').length).toBeLessThanOrEqual(1);
  expect(requests.filter(name => name === 'fixture-alley.png')).toEqual(['fixture-alley.png']);

  // Same-stage retry after a loss resolves the same fixture arena again.
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await page.clock.runFor(2000);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  for (let i = 0; i < 60 && await arena.getAttribute('data-phase') === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena).toHaveAttribute('data-phase', 'loss');
  await page.locator('#restart').click();
  await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena).toHaveAttribute('data-arena', 'fixture-alley');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'fixture-alley');
  const retried = await pixel(page);
  expect(retried!.b, 'same-stage retry keeps the alley art').toBeGreaterThan(retried!.r + 40);
  expect(requests.filter(name => name === 'fixture-yard.png').length, 'the retry never switches back to the old fixture').toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('an arena image failure offers retry of the same ID and an accessible exit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop fixture host');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  const requests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/tests/fixtures/art/')) requests.push(url.split('/').pop() ?? url);
  });
  let failAlley = true;
  await page.route(ALLEY_PNG, route => failAlley ? route.abort() : route.continue());
  await page.route(YARD_PNG, route => route.abort());

  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto(`${proofUrl}?mode=story&arena=fixture-alley`);
  await expect(page.locator('#game-fight [role="alert"]')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#arena')).toHaveAttribute('data-arena', 'fixture-alley');
  await expect(page.locator('#load-status')).toContainText('fixture-alley.png');
  const retry = page.locator('#retry');
  const quit = page.locator('#quit');
  await expect(retry).toBeVisible();
  await expect(quit).toBeVisible();
  await expect(retry).toHaveText('Повторить');
  await expect(quit).toHaveText('В меню');
  await expectReachable(page, '#retry');
  await expectReachable(page, '#quit');

  // Retry keeps the explicitly failed ID and paints its art once the request succeeds.
  failAlley = false;
  await retry.click();
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(page.locator('#arena')).toHaveAttribute('data-arena', 'fixture-alley');
  const painted = await pixel(page);
  expect(painted!.b, 'the retried alley plate paints').toBeGreaterThan(painted!.r + 40);
  expect(requests.filter(name => name === 'fixture-alley.png').length).toBe(2);
  expect(requests.some(name => name === 'fixture-yard.png')).toBe(false);

  // A second failure exposes the accessible exit; activating it reports the route exit.
  await page.evaluate(() => (window as unknown as {
    proofArena: { launch(mode: string, arena: string): void };
  }).proofArena.launch('story', 'fixture-yard'));
  await expect(page.locator('#game-fight [role="alert"]')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#quit')).toBeVisible();
  await expectReachable(page, '#quit');
  await page.locator('#quit').click();
  await expect.poll(() => proofLog(page)).toContain('quit');
  expect(errors).toEqual([]);
});

test('versus keeps one fixture arena across the round transition and the same-arena rematch', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop fixture host');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  const requests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/tests/fixtures/art/')) requests.push(url.split('/').pop() ?? url);
  });
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto(`${proofUrl}?mode=versus&arena=fixture-alley&cpu=1`);
  const arena = page.locator('#arena');
  const fight = page.locator('.versus-fight');
  await expect.poll(() => arena.getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await expect(arena).toHaveAttribute('data-arena', 'fixture-alley');
  await expect(fight).toHaveAttribute('data-arena', 'fixture-alley');
  await expect(fight).toHaveAttribute('data-p2-controller', 'ai');
  const painted = await pixel(page);
  expect(painted!.b, 'the versus plate paints the alley fixture').toBeGreaterThan(painted!.r + 40);
  await page.clock.runFor(2000);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  // Round 1 ends: the next round reuses the same bound arena and the same loaded plate.
  await runClockUntil(page, async () => (await fight.getAttribute('data-launch')) === '2', 600);
  await expect(fight).toHaveAttribute('data-launch', '2');
  await expect(fight).toHaveAttribute('data-versus-phase', 'round');
  await expect(arena).toHaveAttribute('data-arena', 'fixture-alley');
  await expect(page.locator('.round-clock small')).toHaveText('Раунд 2');
  const roundTwo = await pixel(page);
  expect(roundTwo!.b, 'round two keeps the same arena art').toBeGreaterThan(roundTwo!.r + 40);

  // The result board opens and the rematch binds the same arena once more.
  await runClockUntil(page, async () => (await fight.getAttribute('data-versus-phase')) === 'result', 600);
  await expect(page.locator('#versus-result')).toBeVisible();
  await expect(page.locator('#versus-result-score')).toContainText(':');
  await page.locator('#versus-rematch').click();
  await expect(fight).toHaveAttribute('data-versus-phase', 'round');
  await expect(fight).toHaveAttribute('data-launch', '3');
  await expect(fight).toHaveAttribute('data-arena', 'fixture-alley');
  await expect(arena).toHaveAttribute('data-arena', 'fixture-alley');
  await expect(page.locator('#versus-result')).toBeHidden();
  const rematch = await pixel(page);
  expect(rematch!.b, 'the rematch keeps the same arena art').toBeGreaterThan(rematch!.r + 40);
  expect(requests.filter(name => name === 'fixture-alley.png'), 'one plate serves the whole match').toHaveLength(1);
  await page.clock.runFor(2000);
  await expect(arena).toHaveAttribute('data-phase', /countdown|fighting/);

  // A new accepted launch may select another location and paint its own plate.
  await page.evaluate(() => (window as unknown as {
    proofArena: { launch(mode: string, arena: string, controller: string): void };
  }).proofArena.launch('versus', 'fixture-yard', 'human'));
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'fixture-yard');
  await expect(arena).toHaveAttribute('data-arena', 'fixture-yard');
  await expect.poll(() => arena.getAttribute('data-phase')).toMatch(/countdown|fighting/);
  const changed = await pixel(page);
  expect(changed!.r, 'the new accepted launch paints the yard fixture').toBeGreaterThan(changed!.b + 40);
  expect(errors).toEqual([]);
});

test('Story Worker, standalone and Practice still open the courtyard through the common path', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop production routes');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/art/fight/arena')) requests.push(url);
  });
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto(`${origin}/game.html${REDUCED}`);
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await page.locator('#new-game').click();
  await skipIntro(page);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'prologue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  const storyArena = page.locator('#arena');
  await expect(storyArena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(storyArena).toHaveAttribute('data-arena', 'courtyard');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'courtyard');
  await expect(page.locator('body')).toHaveAttribute('data-arena', 'courtyard');

  await page.goto(`${origin}/fight.html${REDUCED}`);
  const standalone = page.locator('#arena');
  await expect(standalone).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(standalone).toHaveAttribute('data-arena', 'courtyard');

  await page.goto(`${origin}/practice.html?from=menu&renderScale=0.25`);
  const practice = page.locator('#arena');
  await expect(practice).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(practice).toHaveAttribute('data-arena', 'courtyard');
  await page.clock.runFor(2000);
  await expect(practice).toHaveAttribute('data-phase', 'fighting');

  const fullLoads = requests.filter(url => url.endsWith('/art/fight/arena.webp'));
  expect(fullLoads.length, 'each host requested the full courtyard plate').toBeGreaterThanOrEqual(3);
  expect(requests.some(url => url.endsWith('arena-thumb.webp')), 'the fight never loads the thumbnail').toBe(false);
  expect(errors).toEqual([]);
});

test('Replay accepts a named arena, resolves legacy omissions and refuses an unknown id', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop replay viewer');
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const fixture = localReplayFixture();
  const namedData = JSON.parse(fixture.buffer.toString('utf8')) as Record<string, unknown>;
  expect(namedData.presentation).toEqual({ arena: 'courtyard' });

  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto('./replay.html');
  const file = page.locator('#replay-file');
  const status = page.locator('#replay-status');
  const arena = page.locator('#replay-arena');
  await expect(file).toBeEnabled();
  await file.setInputFiles(fixture);
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(arena).toHaveAttribute('data-ready', 'true');
  await expect(arena).toHaveAttribute('data-arena', 'courtyard');
  await page.locator('#replay-play').click();
  await page.clock.runFor(100);
  expect(Number(await arena.getAttribute('data-step'))).toBeGreaterThan(0);
  await page.locator('#replay-play').click();

  // Legacy payload without presentation resolves the legacy courtyard.
  const legacyData = JSON.parse(fixture.buffer.toString('utf8')) as Record<string, unknown>;
  delete legacyData.presentation;
  const legacyPath = info.outputPath('legacy-no-arena.json');
  await writeFile(legacyPath, JSON.stringify(legacyData));
  await file.setInputFiles(legacyPath);
  await expect(status).toHaveAttribute('data-state', 'match');
  await expect(arena).toHaveAttribute('data-ready', 'true');
  await expect(arena).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena).toHaveAttribute('data-step', '0');

  // An explicit unknown id is refused at the presentation boundary; the accepted recording stays.
  const unknownData = JSON.parse(fixture.buffer.toString('utf8')) as { presentation?: { arena: string } };
  unknownData.presentation = { arena: 'ghost' };
  const unknownPath = info.outputPath('unknown-arena.json');
  await writeFile(unknownPath, JSON.stringify(unknownData));
  await file.setInputFiles(unknownPath);
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(status).toContainText('неизвестная арена');
  await expect(arena).toHaveAttribute('data-arena', 'courtyard');
  await expect(page.locator('#replay-play')).toBeEnabled();
  expect(errors).toEqual([]);
});
