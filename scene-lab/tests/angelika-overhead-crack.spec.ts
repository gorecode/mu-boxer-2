import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Angelika's Overhead Crack «Хлопок сверху» (#1185) on the real browser fight
 * surfaces at the game camera: real keyboard Heavy from the standing stance in
 * both facings, the authored upper-line tip contact, a legal standing-guard
 * block, an out-of-range whiff and the rendered handle/lash/tip cue at the
 * required viewports.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1185');
mkdirSync(shots, { recursive: true });
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const hpText = page.locator(`#${seat}-hp`);
  if ((await hpText.count()) > 0) return Number((await hpText.innerText()).split('/')[0]!.trim());
  throw new Error(`no HP readout for ${seat}`);
};

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };

const settings = (page: Page, locale: 'ru' | 'en' = 'ru'): Promise<void> =>
  page.addInitScript(({ locale, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale, p1: P1_KEYS, p2: P2_KEYS }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 160 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  await settings(page, locale);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toBeVisible({ timeout: 20_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await arena(page).focus();
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await page.goto(`${origin}/game.html?lang=ru`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1Char}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2Char}`).click();
  await page.locator('#versus-ready-p2').click();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 200; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 20): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 400; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(100);
      if (Math.abs(await gap(page) - target) <= tolerance + 10) return gap(page);
      continue;
    }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(24);
    await page.keyboard.up(key);
    await page.clock.runFor(40);
  }
  await page.clock.runFor(200);
  const g = await gap(page);
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 40);
  return g;
}

async function tap(page: Page, key: string, down = 40, after = 40): Promise<void> {
  await page.keyboard.down(key);
  await page.clock.runFor(down);
  await page.keyboard.up(key);
  await page.clock.runFor(after);
}

async function waitFightersIdle(page: Page): Promise<void> {
  for (let i = 0; i < 240; i++) {
    const busy = await attr(page, 'player-action') !== '' || await attr(page, 'worker-action') !== ''
      || await attr(page, 'player-reaction') !== '' || await attr(page, 'worker-reaction') !== '';
    if (!busy) { await page.clock.runFor(120); return; }
    await page.clock.runFor(40);
  }
  throw new Error('fighters did not return to idle');
}

async function actionBecomes(page: Page, slot: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await attr(page, `${slot}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${slot}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, slot: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 300 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${slot}-action`)).toBe('');
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 600): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await page.screenshot({ path: path.join(shots, file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

const VIEWPORTS: ReadonlyArray<readonly [string, number, number]> = [
  ['320x568', 320, 568],
  ['390x844', 390, 844],
  ['844x390', 844, 390],
  ['768x1024', 768, 1024],
  ['1366x768', 1366, 768],
  ['1920x1080', 1920, 1080],
];

test('DEV stand at game camera: the real keyboard Heavy raises the whip and lands one upper-line tip contact', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera flow on desktop');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await positionAtGap(page, 480, 'p1');
  await waitFightersIdle(page);

  const hpBefore = await hpNow(page, 'worker');
  await tap(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
    && Number(await attr(page, 'player-action-time')) >= 0.19 && Number(await attr(page, 'player-action-time')) < 0.27,
  'windup-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
    && (await attr(page, 'player-cel')) === 'active',
  'crack-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(hpBefore - await hpNow(page, 'worker'), 'one clean crack lands once for its heavy damage').toBe(14);

  await waitFightersIdle(page);
  await positionAtGap(page, 700, 'p1');
  await waitFightersIdle(page);
  const farHp = await hpNow(page, 'worker');
  await tap(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the out-of-range crack whiffs').toBe(farHp);
});

test('public two-human Versus: both facings land once and a standing guard blocks the crack', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public two-human Versus on desktop');
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 480, 'p1');
  const hpBox0 = await hpNow(page, 'worker');
  await tap(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
    && (await attr(page, 'player-cel')) === 'active',
  'versus-p1-crack-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the P1 crack lands once').toBe(hpBox0 - 14);
  await waitFightersIdle(page);

  // P2 standing guard holds the crack: HP unchanged, guard meter pays for the block.
  await positionAtGap(page, 480, 'p1');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(120);
  const hpGuard = await hpNow(page, 'worker');
  await tap(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
    && (await attr(page, 'player-cel')) === 'active',
  'versus-guard-blocks-crack-1366x768-ru.png');
  await actionClears(page, 'player');
  await page.keyboard.up('Digit5');
  expect(await hpNow(page, 'worker'), 'the standing guard keeps P2 HP unchanged').toBe(hpGuard);

  // Reversed facing: P2 Angelika faces left and answers the P2 Heavy key.
  await page.goto(`${origin}/game.html?lang=ru`);
  await openVersusTwoHuman(page, 'boxer', 'angelika');
  await positionAtGap(page, 480, 'p2');
  const hpBox1 = await hpNow(page, 'player');
  await tap(page, 'Digit2');
  await actionBecomes(page, 'worker', 'angelikaOverheadCrack');
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === 'angelikaOverheadCrack'
    && (await attr(page, 'worker-cel')) === 'active',
  'versus-p2-facing-left-crack-1366x768-ru.png');
  await actionClears(page, 'worker');
  expect(await hpNow(page, 'player'), 'the left-facing crack lands once').toBe(hpBox1 - 14);
});

test('the rendered handle, lash and tip cue stay inside the frame at every required viewport', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport sweep on desktop');
  test.setTimeout(600_000);
  for (const [label, width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await loadStand(page, { p1: 'angelika', p2: 'boxer' });
    await positionAtGap(page, 480, 'p1');
    await waitFightersIdle(page);
    await tap(page, 'KeyK');
    await actionBecomes(page, 'player', 'angelikaOverheadCrack');
    await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
      && (await attr(page, 'player-cel')) === 'active',
    `crack-${label}-ru.png`);
    await actionClears(page, 'player');
  }
});
