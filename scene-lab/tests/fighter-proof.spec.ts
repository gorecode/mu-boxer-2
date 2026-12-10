import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The registration-proof browser acceptance (#517): the test-only scout, one
 * `defineFighterRegistry` call, reaches every surface through its real entry
 * point — the stand app, the practice harness, the animation viewer with its
 * direct link, the lighting lab factory. The evidence is the real Canvas and
 * the app's own diagnostic datasets, reviewed by eye from the saved shots.
 */
const hostUrl = harness.devUrl('/tests/fixtures/proof-host.html');
const practiceUrl = harness.devUrl('/tests/fixtures/proof-practice.html');
const viewerUrl = harness.devUrl('/tests/fixtures/proof-viewer.html');
const lightingUrl = harness.devUrl('/tests/fixtures/proof-lighting.html');
const shots = path.resolve(process.cwd(), '../docs/design/issue-517');
test.use({ video: 'off' });

/** The app's own diagnostic datasets; every call runs inside the page. */
const seatData = (page: Page, seat: string) => page.evaluate(seat =>
  (window as unknown as { proofHost: { seatData(seat: string): Record<string, string> } }).proofHost.seatData(seat), seat);
const hudName = (page: Page, seat: string) => page.evaluate(seat =>
  (window as unknown as { proofHost: { hudName(seat: string): string } }).proofHost.hudName(seat), seat);

/** Opens the proof fight host and waits for the live phase. */
async function openProofHost(page: Page, query: string): Promise<void> {
  await page.goto(`${hostUrl}?renderScale=0.25&${query}`);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  for (let i = 0; i < 300 && await arena.getAttribute('data-phase') !== 'fighting'; i++) await page.waitForTimeout(20);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
}

test.beforeAll(() => mkdirSync(shots, { recursive: true }));

test('the walk-variant scout walks on the stand canvas with its own art and name', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openProofHost(page, 'walk=1');

  // Discovery and selected identity through the real app state: the scout sits
  // in seat p1, the HUD names him, the lineup is the declared pair.
  await expect(page.locator('#arena')).toHaveAttribute('data-player-character', 'scout');
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'boxer');
  expect((await seatData(page, 'player')).character).toBe('scout');
  expect(await hudName(page, 'left')).toContain('РАЗВЕДЧИК');
  await page.screenshot({ path: path.join(shots, 'proof-host-scout-idle-1366x768-ru.png') });

  // The owned walk clip plays through real keys: the walk cel leaves the idle
  // one and the pose follows the declared clip while the scout advances.
  await page.keyboard.down('d');
  let walkCel: string | null = null;
  for (let i = 0; i < 100 && !walkCel; i++) {
    await page.waitForTimeout(20);
    walkCel = (await seatData(page, 'player')).walkCel || null;
  }
  await page.keyboard.up('d');
  expect(walkCel, 'the idle-fallback HUD reports a live walk cel').not.toBeNull();
  const cel = Number(walkCel);
  expect(cel, 'the walk position inside the declared six-cel clip').toBeGreaterThanOrEqual(0);
  expect(cel).toBeLessThanOrEqual(5);
  await page.screenshot({ path: path.join(shots, 'proof-host-scout-walk-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});

test('the idle-only scout stays selectable and safely idle on the stand', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openProofHost(page, 'walk=0');

  // No moves: the seat keeps the selected identity, answers nothing and holds
  // its declared idle cel while ordinary input and the CPU Boxer run around it.
  await expect(page.locator('#arena')).toHaveAttribute('data-player-character', 'scout');
  await page.keyboard.down('a');
  await page.keyboard.down('j');
  await page.waitForTimeout(600);
  await page.keyboard.up('a');
  await page.keyboard.up('j');
  const after = await seatData(page, 'player');
  expect(after.idleCel, 'the declared idle cel of the fixture').toBe('1');
  expect(after.walkCel, 'no walk clip: the idle-fallback HUD reports none').toBe('');
  expect(after.pose, 'the idle-only scout keeps his own idle drawing').toBe('1');
  await page.screenshot({ path: path.join(shots, 'proof-host-scout-idle-only-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});

test('the practice harness discovers the scout in its registry-derived seat pickers', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${practiceUrl}?renderScale=0.25&walk=1`);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  for (let i = 0; i < 300 && await arena.getAttribute('data-phase') !== 'fighting'; i++) await page.waitForTimeout(20);

  // The pause setup lists every registered fighter; the scout is pickable as
  // the trainee through the real buttons. Free mode first, the same route the
  // practice page takes through the pause picker.
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-pause-picker')).toBeVisible();
  await page.locator('#practice-pause-picker button[data-practice-mode="free"]').click();
  await expect(arena).toHaveAttribute('data-practice-mode', 'free', { timeout: 15_000 });
  await expect(arena).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-free-setup')).toBeVisible();
  const options = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLButtonElement>('#practice-free-setup [data-player]')].map(button => button.dataset.player ?? ''));
  expect(options).toEqual(['boxer', 'worker', 'officer', 'scout']);
  await page.locator('#practice-free-setup [data-player="scout"]').click();
  await expect(arena).toHaveAttribute('data-free-player', 'scout');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('РАЗВЕДЧИК');
  await page.keyboard.press('Escape');
  for (let i = 0; i < 300 && await arena.getAttribute('data-phase') !== 'fighting'; i++) await page.waitForTimeout(20);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-character', 'scout');
  await page.screenshot({ path: path.join(shots, 'proof-practice-scout-trainee-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});

test('the animation viewer resolves the scout through its real direct link and catalog', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${viewerUrl}?char=scout`);
  await expect(page.locator('#proof-status')).toHaveText('ready', { timeout: 60_000 });

  // Discovery: the fixture joins the catalog options; the direct link resolved
  // its id; the scene list comes from the scout's own descriptor.
  expect(await page.evaluate(() => (window as unknown as { proofViewer: { charOptions(): string[] } }).proofViewer.charOptions()))
    .toEqual(['boxer', 'worker', 'officer', 'scout']);
  expect(await page.evaluate(() => (window as unknown as { proofViewer: { char(): string } }).proofViewer.char())).toBe('scout');
  const scenes = await page.evaluate(() => (window as unknown as { proofViewer: { scenes(): string[] } }).proofViewer.scenes());
  expect(scenes.length).toBeGreaterThan(0);
  // Drawing evidence: the drawn cels are the scout's declared idle drawing.
  await page.evaluate(() => (window as unknown as { proofViewer: { seekStep(step: number): void } }).proofViewer.seekStep(0));
  const drawings = await page.evaluate(() => (window as unknown as { proofViewer: { actorDrawings(): number[] } }).proofViewer.actorDrawings());
  expect(drawings.length).toBeGreaterThan(0);
  expect(drawings.every(cel => cel === 1), `the scout draws his own cel, got ${drawings}`).toBe(true);
  await page.screenshot({ path: path.join(shots, 'proof-viewer-scout-direct-link-1366x768-ru.png') });

  // The select keeps working across the whole registry: switching to the
  // Officer through the same controls resolves his own scenes.
  await page.locator('#proof-char').selectOption('officer');
  expect(await page.evaluate(() => (window as unknown as { proofViewer: { char(): string } }).proofViewer.char())).toBe('officer');
  expect(await page.evaluate(() => (window as unknown as { proofViewer: { scenes(): string[] } }).proofViewer.scenes().length)).toBeGreaterThan(0);
  expect(errors.join('\n'), 'no page errors').toBe('');
});

test('the lighting lab stages the fixture lineup through its real factory', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop WebGL route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${lightingUrl}?walk=1`);
  await page.waitForFunction(() => (document.getElementById('host-log')?.textContent ?? '').includes('ready'), undefined, { timeout: 60_000 });

  expect(await page.evaluate(() => (window as unknown as { proofLighting: { lineup(): { p1: string; p2: string } | null } }).proofLighting.lineup()))
    .toEqual({ p1: 'scout', p2: 'boxer' });
  expect(await page.evaluate(() => (window as unknown as { proofLighting: { missing(): string | null } }).proofLighting.missing())).toBeNull();
  await page.evaluate(() => (window as unknown as { proofLighting: { seek(seconds: number): void } }).proofLighting.seek(1));
  expect(await page.evaluate(() => (window as unknown as { proofLighting: { fight(): { p1: string; p2: string } | null } }).proofLighting.fight()))
    .toEqual({ p1: 'scout', p2: 'boxer' });
  await expect(page.locator('#baseline')).toHaveAttribute('data-lineup-p1', 'scout');
  await expect(page.locator('#lit')).toHaveAttribute('data-lineup-p1', 'scout');
  await page.screenshot({ path: path.join(shots, 'proof-lighting-scout-lineup-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});
