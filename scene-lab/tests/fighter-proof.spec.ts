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
const storyUrl = harness.devUrl('/tests/fixtures/proof-story.html');
const versusUrl = harness.devUrl('/tests/fixtures/proof-versus.html');
const cameraUrl = harness.devUrl('/tests/fixtures/proof-camera.html');
const getupUrl = harness.devUrl('/tests/fixtures/proof-getup.html');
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
  // The kept-open setup (#1009): the selection rebuilds into the same pause.
  await expect(arena).toHaveAttribute('data-free-player', 'scout');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('РАЗВЕДЧИК');
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });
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
  // The lab loads every registered sprite set, WebGL textures and normal maps:
  // the registered composition grows with each approved set (#970), so the
  // whole-registry load needs more than the default 30 s on a CI runner.
  test.setTimeout(120_000);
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

type ProofLightingApi = {
  missing(): string | null;
  lineup(): { p1: string; p2: string } | null;
  seek(seconds: number): void;
  lab(): { scenario(id: string): void; restart(): void; stats(): { scenario: string } } | undefined;
};
const proofLightingProbe = (page: Page): Promise<{ missing: string | null; scenario: string; lineup: { p1: string; p2: string } | null }> =>
  page.evaluate(() => {
    const api = (window as unknown as { proofLighting: ProofLightingApi }).proofLighting;
    return { missing: api.missing(), scenario: api.lab()!.stats().scenario, lineup: api.lineup() };
  });

test('the lighting lab resolves an incompatible direct link onto the neutral fallback (#552)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop WebGL route');
  // Two full lab loads (every registered sprite set, WebGL textures and normal maps) need more than the default 30 s on a CI runner.
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  const waitReady = async (): Promise<void> => {
    await page.waitForFunction(() => (document.getElementById('host-log')?.textContent ?? '').includes('ready'), undefined, { timeout: 60_000 });
  };

  // A direct link into jabs on the idle-only scout lineup: startup resolves
  // through the same requirement resolver as activation — both panes keep the
  // neutral stance and the missing condition is named, not silent.
  await page.goto(`${lightingUrl}?walk=1&scenario=jabs`);
  await waitReady();
  const expectedMissing = 'РАЗВЕДЧИК не владеет: джеб — «Джеб, второй, боковой» заменён нейтральным прогоном';
  expect(await proofLightingProbe(page)).toEqual({ missing: expectedMissing, scenario: 'idle', lineup: { p1: 'scout', p2: 'boxer' } });
  for (const canvas of ['#baseline', '#lit']) {
    await expect(page.locator(canvas)).toHaveAttribute('data-scenario', 'idle');
    await expect(page.locator(canvas)).toHaveAttribute('data-lineup-p1', 'scout');
    await expect(page.locator(canvas)).toHaveAttribute('data-player-action', '');
    await expect(page.locator(canvas)).toHaveAttribute('data-worker-action', '');
  }
  await page.screenshot({ path: path.join(shots, 'proof-lighting-jabs-fallback-1366x768-ru.png') });

  // A compatible preset clears the explanation; the same jabs request falls
  // back again through the activation path that used to throw on the scout.
  await page.evaluate(() => (window as unknown as { proofLighting: ProofLightingApi }).proofLighting.lab()!.scenario('idle'));
  expect((await proofLightingProbe(page)).missing).toBeNull();
  await page.evaluate(() => (window as unknown as { proofLighting: ProofLightingApi }).proofLighting.lab()!.scenario('jabs'));
  const fallback = await proofLightingProbe(page);
  expect(fallback.scenario, 'the requested jabs stays resolved onto the neutral preview').toBe('idle');
  expect(fallback.missing).toBe(expectedMissing);

  // Seek and restart carry the resolved preset: the fallback and its
  // explanation survive both, and the seated scout keeps his stance.
  await page.evaluate(() => (window as unknown as { proofLighting: ProofLightingApi }).proofLighting.seek(1));
  expect(await proofLightingProbe(page)).toEqual(fallback);
  await page.evaluate(() => (window as unknown as { proofLighting: ProofLightingApi }).proofLighting.lab()!.restart());
  expect(await proofLightingProbe(page)).toEqual(fallback);
  await page.screenshot({ path: path.join(shots, 'proof-lighting-jabs-fallback-seek-1366x768-ru.png') });

  // The built-in Boxer pair still runs the authored jabs: the resolution only
  // replaces what the seated lineup cannot stage.
  await page.goto(`${lightingUrl}?scenario=jabs&p1=boxer`);
  await waitReady();
  const compatible = await proofLightingProbe(page);
  expect(compatible.scenario).toBe('jabs');
  expect(compatible.missing).toBeNull();
  await expect(page.locator('#baseline')).toHaveAttribute('data-scenario', 'jabs');
  await expect(page.locator('#lit')).toHaveAttribute('data-scenario', 'jabs');
  expect(errors.join('\n'), 'no page errors').toBe('');
});

/** Waits for the versus host countdown to reach the live phase. */
async function waitVersus(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  await expect(arena).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => arena.getAttribute('data-phase'), { timeout: 30_000 }).toBe('fighting');
}

test('the authored story matchup routes the scout through the real fight screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${storyUrl}?renderScale=0.25`);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect.poll(async () => arena.getAttribute('data-phase'), { timeout: 30_000 }).toBe('fighting');

  // The fixture stage is plain story data: the real screen resolves its fight
  // encounter, seats the scout on p2 and draws the scout's own idle cel.
  expect(await page.evaluate(() => (window as unknown as { proofStory: { stage(): { id: string; character: string | null } } }).proofStory.stage()))
    .toEqual({ id: 'precinct', character: 'scout' });
  await expect(arena).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena).toHaveAttribute('data-opponent-character', 'scout');
  expect(await page.evaluate(() => (window as unknown as { proofStory: { hudName(seat: string): string } }).proofStory.hudName('right')))
    .toContain('РАЗВЕДЧИК');
  expect(await arena.getAttribute('data-worker-idle-cel'), 'the scout owns the second Officer cel').toBe('1');
  expect(await arena.getAttribute('data-worker-pose'), 'the drawn pose is the scout idle cel').toBe('1');
  await page.screenshot({ path: info.outputPath('proof-story-scout-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});

/** The first key of a seat joins its keyboard device; the next press is the combat input. */
async function claimSeat(page: Page, code: string, seat: 'p1' | 'p2'): Promise<void> {
  await page.keyboard.press(code);
  await expect.poll(() => page.evaluate(seat =>
    document.querySelector('main.fight-page')?.getAttribute(`data-${seat}-device`) ?? '', seat), { timeout: 5_000 }).not.toBe('');
}

test('both versus human seats run the scout with its own identity, name and walk cel', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });

  // p1 human: the scout in the left seat walks its declared clip on D.
  await page.goto(`${versusUrl}?p1=scout&p2=boxer&walk=1&renderScale=0.25`);
  await waitVersus(page);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-player-character', 'scout');
  await expect(arena).toHaveAttribute('data-worker-character', 'boxer');
  expect(await page.evaluate(() => (window as unknown as { proofVersus: { hudName(seat: string): string } }).proofVersus.hudName('left')))
    .toContain('Разведчик');
  await claimSeat(page, 'KeyD', 'p1');
  await page.keyboard.down('KeyD');
  await expect.poll(() => arena.getAttribute('data-player-walk-cel'), { timeout: 5_000 }).not.toBe('');
  await page.keyboard.up('KeyD');
  const p1Walk = Number(await arena.getAttribute('data-player-walk-cel'));
  expect(p1Walk).toBeGreaterThanOrEqual(0);
  expect(p1Walk).toBeLessThanOrEqual(5);
  await page.screenshot({ path: info.outputPath('proof-versus-p1-human-scout-1366x768-ru.png') });

  // p2 human: the same host seats the scout on the right and its own keys drive it.
  await page.goto(`${versusUrl}?p1=boxer&p2=scout&walk=1&renderScale=0.25`);
  await waitVersus(page);
  await expect(arena).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena).toHaveAttribute('data-worker-character', 'scout');
  expect(await page.evaluate(() => (window as unknown as { proofVersus: { hudName(seat: string): string } }).proofVersus.hudName('right')))
    .toContain('Разведчик');
  await claimSeat(page, 'ArrowRight', 'p2');
  await page.keyboard.down('ArrowRight');
  await expect.poll(() => arena.getAttribute('data-worker-walk-cel'), { timeout: 5_000 }).not.toBe('');
  await page.keyboard.up('ArrowRight');
  const p2Walk = Number(await arena.getAttribute('data-worker-walk-cel'));
  expect(p2Walk).toBeGreaterThanOrEqual(0);
  expect(p2Walk).toBeLessThanOrEqual(5);
  await page.screenshot({ path: info.outputPath('proof-versus-p2-human-scout-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});

test('the versus pause guide resolves the scout through the host registry (#580)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });

  // p1 human: the guide opens for the seated scout and renders its declared
  // empty repertoire — no rows, no borrowed entries, no page error.
  await page.goto(`${versusUrl}?p1=scout&p2=boxer&walk=1&renderScale=0.25`);
  await waitVersus(page);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-player-character', 'scout');
  await claimSeat(page, 'KeyD', 'p1');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  const guideName = page.locator('#versus-guide-name');
  const list = page.locator('#versus-guide-list');
  await expect(guideName).toHaveText('Разведчик');
  await expect(page.locator('#versus-moves')).toBeVisible();
  await expect(list).toBeAttached();
  expect(await list.locator('li').count(), 'the idle-only scout keeps no move rows').toBe(0);
  await page.screenshot({ path: info.outputPath('proof-versus-guide-scout-empty-1366x768-ru.png') });

  // The seat switch stays navigable: the boxer seat keeps its own entries.
  await page.locator('#versus-guide-p2').click();
  await expect(guideName).toHaveText('Боксёр');
  expect(await list.locator('li').count(), 'the built-in fighter keeps its rows').toBeGreaterThan(0);
  await page.locator('#versus-guide-p1').click();
  await expect(guideName).toHaveText('Разведчик');
  expect(await list.locator('li').count()).toBe(0);
  await page.locator('#versus-guide-back').click();
  await page.screenshot({ path: info.outputPath('proof-versus-guide-scout-p1-1366x768-ru.png') });

  // p2 human: the same host opens the guide for the scout on the right and
  // switches back and forth between Scout and Boxer without a page error.
  await page.goto(`${versusUrl}?p1=boxer&p2=scout&walk=1&renderScale=0.25`);
  await waitVersus(page);
  await expect(arena).toHaveAttribute('data-worker-character', 'scout');
  await claimSeat(page, 'ArrowRight', 'p2');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await expect(guideName).toHaveText('Боксёр');
  await page.locator('#versus-guide-p2').click();
  await expect(guideName).toHaveText('Разведчик');
  expect(await list.locator('li').count()).toBe(0);
  await page.locator('#versus-guide-p1').click();
  await expect(guideName).toHaveText('Боксёр');
  await page.screenshot({ path: info.outputPath('proof-versus-guide-scout-p2-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});

test('the versus CPU seat runs the scout through the generic neutral policy', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop versus route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${versusUrl}?p1=boxer&p2=scout&cpu=1&renderScale=0.25`);
  await waitVersus(page);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-worker-character', 'scout');
  await expect(arena).toHaveAttribute('data-player-character', 'boxer');
  expect(await page.evaluate(() => (window as unknown as { proofVersus: { p2Controller(): string } }).proofVersus.p2Controller())).toBe('ai');
  expect(await arena.getAttribute('data-worker-idle-cel'), 'the idle-only scout holds its declared idle cel').toBe('1');
  expect(await arena.getAttribute('data-worker-pose')).toBe('1');
  expect(await arena.getAttribute('data-worker-action'), 'the neutral default answers no command').toBe('');
  await page.screenshot({ path: info.outputPath('proof-versus-cpu-scout-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});

test('the camera lab host stages and draws the scout through its real factory', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${cameraUrl}?walk=1`);
  await expect(page.locator('html')).toHaveAttribute('data-proof-mounted', 'true');
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

  expect(await page.evaluate(() => (window as unknown as { proofCamera: { lineup(): { p1: string; p2: string } } }).proofCamera.lineup()))
    .toEqual({ p1: 'scout', p2: 'boxer' });
  expect(await page.evaluate(() => (window as unknown as { proofCamera: { scenario(): string } }).proofCamera.scenario()))
    .toBe('approach');
  await expect(page.locator('#baseline')).toHaveAttribute('data-lineup-p1', 'scout');
  await expect(page.locator('#camera')).toHaveAttribute('data-lineup-p1', 'scout');
  expect(await page.evaluate(() => (window as unknown as { proofCamera: { hudName(): string } }).proofCamera.hudName())).toContain('РАЗВЕДЧИК');

  // Seek into the forward walk: both panes draw the scout's own declared cel.
  await page.evaluate(() => (window as unknown as { proofCamera: { seek(seconds: number): void } }).proofCamera.seek(.8));
  const seat = await page.evaluate(() => (window as unknown as { proofCamera: { seatData(prefix: string): Record<string, string> } }).proofCamera.seatData('player'));
  expect(seat.character).toBe('scout');
  expect(Number(seat.walkCel), `the walk cel comes from the owned clip (got ${seat.walkCel})`).toBeGreaterThanOrEqual(0);
  expect(Number(seat.walkCel)).toBeLessThanOrEqual(5);
  expect(Number(seat.pose)).toBeGreaterThanOrEqual(2);
  expect(Number(seat.pose)).toBeLessThanOrEqual(7);
  await page.screenshot({ path: info.outputPath('proof-camera-scout-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});

test('the get-up lab host stages and draws the scout through its real factory', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas route');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${getupUrl}?walk=1`);
  await expect(page.locator('html')).toHaveAttribute('data-proof-mounted', 'true');
  await expect(page.locator('#experiment')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

  expect(await page.evaluate(() => (window as unknown as { proofGetup: { scenario(): string } }).proofGetup.scenario())).toBe('preview');
  expect(await page.evaluate(() => (window as unknown as { proofGetup: { note(): string } }).proofGetup.note()))
    .toContain('РАЗВЕДЧИК');
  await expect(page.locator('#baseline')).toHaveAttribute('data-lineup-p1', 'scout');
  await expect(page.locator('#experiment')).toHaveAttribute('data-lineup-p1', 'scout');
  expect(await page.evaluate(() => (window as unknown as { proofGetup: { hudName(): string } }).proofGetup.hudName())).toContain('РАЗВЕДЧИК');

  await page.evaluate(() => (window as unknown as { proofGetup: { seek(seconds: number): void } }).proofGetup.seek(.8));
  for (const id of ['baseline', 'experiment'] as const) {
    const seat = await page.evaluate(id => (window as unknown as { proofGetup: { seatData(id: string, prefix: string): Record<string, string> } }).proofGetup.seatData(id, 'player'), id);
    expect(seat.character, `${id} keeps the selected seat`).toBe('scout');
    expect(Number(seat.walkCel), `${id} walks its owned clip (got ${seat.walkCel})`).toBeGreaterThanOrEqual(0);
    expect(Number(seat.walkCel)).toBeLessThanOrEqual(5);
    expect(Number(seat.pose)).toBeGreaterThanOrEqual(2);
    expect(Number(seat.pose)).toBeLessThanOrEqual(7);
  }
  await page.screenshot({ path: info.outputPath('proof-getup-scout-1366x768-ru.png') });
  expect(errors.join('\n'), 'no page errors').toBe('');
});

test('the packaged dist serves no scout content or fixture route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop package route');
  // The preview server serves the same dist the Pages packager stages, so this
  // is the artifact contract rather than the dev-server fixture graph (#560).
  await page.goto(harness.previewUrl('/game.html'));
  const body = await page.evaluate(() => document.body.innerHTML);
  expect(body).not.toContain('Разведчик');
  expect(await page.evaluate(() => 'proofStory' in window || 'proofVersus' in window || 'proofCamera' in window)).toBe(false);
  const fixture = await page.request.get(harness.previewUrl('/tests/fixtures/proof-story.html'));
  const fixtureBody = await fixture.text();
  expect(fixtureBody).not.toContain('proofStory');
  expect(fixtureBody).not.toContain('Разведчик');
  expect(fixtureBody).not.toContain('Proof story fight');
});
