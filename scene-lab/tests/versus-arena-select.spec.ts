import { pinRoundSeed } from './round-seed.ts';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { driveToKnockout, waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';

/**
 * Issue #781: the P1-operated Versus arena step. The dev fixture mounts the
 * real GameApp and shared launch path with a two-entry (or one/zero/long)
 * fixture catalog; all art and names are fixture content. Inputs are real
 * keyboard, pointer/touch events and an API-emulated Standard pad.
 */
const proofBase = (catalog = 'two'): string =>
  harness.devUrl(`/tests/fixtures/proof-versus-select.html?catalog=${catalog}`);

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
  };
}

interface FixtureWindow extends Window {
  proofVersusSelect: {
    setRandom(values: readonly number[]): void;
    randomCalls(): number;
    arenaNames(): Record<string, string>;
  };
}

const ALIASES = {
  yard: 'fixture-yard',
  alley: 'fixture-alley',
  random: 'arena-option-random',
} as const;

async function setButton(page: Page, slot: number, index: number, pressed: boolean): Promise<void> {
  await page.evaluate(({ slot, index, pressed }) => {
    (window as unknown as PadsWindow).__pads.setButton(slot, index, pressed);
  }, { slot, index, pressed });
}

async function frames(page: Page, count = 3): Promise<void> {
  await page.evaluate(async (times: number) => {
    for (let i = 0; i < times; i += 1) await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
  }, count);
}

async function padPress(page: Page, slot: number, index: number): Promise<void> {
  await setButton(page, slot, index, true);
  await page.waitForTimeout(80);
  await setButton(page, slot, index, false);
  await page.waitForTimeout(80);
}

async function installPads(page: Page, count: number): Promise<void> {
  await page.addInitScript((slots: number) => {
    const ids = ['Xbox Wireless Controller', 'DualSense Wireless Controller'];
    const make = (id: string, index: number) => ({
      id,
      index,
      connected: true,
      mapping: 'standard',
      timestamp: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = Array.from({ length: slots }, (_, index) => make(ids[index] ?? `Pad ${index}`, index));
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => pads.filter(pad => pad.connected),
    });
    (window as unknown as PadsWindow).__pads = {
      setButton(slot, index, pressed) {
        const state = pads[slot]!.buttons[index]!;
        state.pressed = pressed;
        state.value = pressed ? 1 : 0;
      },
      connect(slot, connected) { pads[slot]!.connected = connected; },
    };
  }, count);
}

async function openHost(
  page: Page,
  options: { catalog?: string; locale?: 'ru' | 'en'; viewport?: { width: number; height: number } } = {},
): Promise<void> {
  const { catalog = 'two', locale = 'ru', viewport } = options;
  await page.addInitScript(({ locale }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
    }));
  }, { locale });
  if (viewport) await page.setViewportSize(viewport);
  await page.goto(proofBase(catalog));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
}

async function picksTwo(page: Page): Promise<void> {
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
}

async function picksCpu(page: Page): Promise<void> {
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
}

async function expectReachable(page: Page, selector: string, minSize = 44): Promise<void> {
  const box = await page.locator(selector).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return {
      top: rect.top, left: rect.left, width: rect.width, height: rect.height,
      innerWidth: window.innerWidth, innerHeight: window.innerHeight,
      hit: !!hit && (hit === element || element.contains(hit)),
    };
  });
  expect(box.top, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(box.left, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(box.top + box.height, `${selector} bottom`).toBeLessThanOrEqual(box.innerHeight + 0.5);
  expect(box.left + box.width, `${selector} right`).toBeLessThanOrEqual(box.innerWidth + 0.5);
  expect(box.width, `${selector} width`).toBeGreaterThanOrEqual(minSize);
  expect(box.height, `${selector} height`).toBeGreaterThanOrEqual(minSize);
  expect(box.hit, `${selector} is the hit target at its centre`).toBe(true);
}

async function arenaPixel(page: Page, x = 8, y = 8): Promise<{ r: number; g: number; b: number; a: number } | null> {
  return page.evaluate(({ x, y }) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena');
    if (!canvas) return null;
    const sx = canvas.width / 1600, sy = canvas.height / 900;
    const data = canvas.getContext('2d')?.getImageData(Math.round(x * sx), Math.round(y * sy), 1, 1).data;
    return data ? { r: data[0]!, g: data[1]!, b: data[2]!, a: data[3]! } : null;
  }, { x, y });
}

async function waitArenaPaint(page: Page, arenaId: string): Promise<void> {
  const arena = page.locator('#arena');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', arenaId, { timeout: 30_000 });
  await expect(arena).toHaveAttribute('data-arena', arenaId, { timeout: 30_000 });
  await expect.poll(() => arena.getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect.poll(() => arenaPixel(page), { timeout: 15_000 }).not.toBeNull();
}

test('keyboard two-human chooser: highlight, P2 cannot take over, Back keeps picks, Start launches alley art', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openHost(page, { viewport: { width: 1366, height: 768 } });
  await picksTwo(page);

  // Locked fighter names, catalog order, initial first entry and its localized name.
  await expect(page.locator('#arena-lineup')).toContainText('Боксёр');
  await expect(page.locator('#arena-lineup')).toContainText('Боксёр');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '0');
  await expect(page.locator('#arena-option-fixture-yard')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный двор');
  await expect(page.locator('#arena-option-fixture-yard')).toBeFocused();

  // P1 keyboard moves the highlight; only highlight changes the preview/name.
  await page.keyboard.press('KeyD');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-option-fixture-alley')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'fixture-alley');
  await expect(page.locator('#arena-option-fixture-alley')).toBeFocused();

  // P2's keyboard group and confirm cannot move or confirm the arena.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Numpad7');
  await page.keyboard.press('Digit1');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
  await expect(page.locator('.versus-fight')).toHaveCount(0);

  // Escape/Back returns one step: devices stay attached, fighter picks remain,
  // the last confirmed fighter reopens and its confirm gets focus back.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'boxer');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'boxer');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');

  // Confirm the reopened fighter again with real keyboard activation; the arena
  // step restarts on its initial entry, the P1 keyboard picks alley and confirms.
  await page.keyboard.press('Enter');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-option-fixture-alley')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('KeyJ');
  await waitArenaPaint(page, ALIASES.alley);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  const painted = await arenaPixel(page);
  expect(painted).not.toBeNull();
  expect(painted!.b, 'the non-default alley fixture visibly paints').toBeGreaterThan(painted!.r + 40);
  expect(errors).toEqual([]);
});

test('two emulated pads drive two-human arena choice; P2 pad cannot move or confirm, Back preserves picks', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await installPads(page, 2);
  await openHost(page, { viewport: { width: 1366, height: 768 } });
  await frames(page);

  // P1 pad joins and answers two players; P2 pad joins; stays on p2.
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await padPress(page, 1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'pad:2');

  // The last fighter confirm (P2 South) opens the arena step and does not leak
  // into an arena confirmation.
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await padPress(page, 1, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('.versus-fight')).toHaveCount(0);

  // P1 pad walks to the alley; P2 pad directions and South are ignored.
  await padPress(page, 0, 15);
  await expect(page.locator('#arena-option-fixture-alley')).toHaveAttribute('aria-pressed', 'true');
  await padPress(page, 1, 14);
  await padPress(page, 1, 15);
  await padPress(page, 1, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // East/B returns one step and keeps both pads attached to their picks.
  await padPress(page, 0, 1);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();

  // P2 pad confirms the reopened fighter; the highlighted alley stays selected and P1 starts it.
  await padPress(page, 1, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-option-fixture-alley')).toHaveAttribute('aria-pressed', 'true');
  await padPress(page, 0, 0);
  await waitArenaPaint(page, ALIASES.alley);
  const painted = await arenaPixel(page);
  expect(painted!.b, 'the pad-launched alley fixture paints').toBeGreaterThan(painted!.r + 40);
  expect(errors).toEqual([]);
});

test('CPU visit pointer flow: a failed thumbnail keeps the name and usable controls, Start launches the painted arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pointer route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/tests/fixtures/art/fixture-alley-thumb.png', route => route.abort());
  await openHost(page, { viewport: { width: 1366, height: 768 } });
  await picksCpu(page);
  await expect(page.locator('#arena-lineup')).toContainText('Рабочий');
  // The device-free CPU seat owns no input; P2's keyboard group cannot move or confirm.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Numpad7');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '0');

  await page.locator('#arena-option-fixture-alley').click();
  await expect(page.locator('#arena-option-fixture-alley')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-art', 'missing');
  await expectReachable(page, '#arena-option-fixture-yard');
  await expectReachable(page, '#arena-option-fixture-alley');
  await expectReachable(page, '#arena-option-random');
  await expect(page.locator('#arena-back')).toHaveCount(0);
  await expectReachable(page, '#arena-start-venue', 0);
  await expect(page.locator('#arena-start-venue')).toContainText('Фикстурный переулок');
  await expectReachable(page, '#arena-start');

  // Selection and action buttons stay usable after the thumbnail failure; the
  // fight loads the full plate of the same chosen location.
  await page.locator('#arena-start').click();
  await waitArenaPaint(page, ALIASES.alley);
  const painted = await arenaPixel(page);
  expect(painted!.b, 'alley fixture paints despite its failed thumbnail').toBeGreaterThan(painted!.r + 40);
  expect(errors).toEqual([]);
});

test('a required pad disconnect on the arena step returns to seat recovery and no fight starts', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await installPads(page, 1);
  await openHost(page, { viewport: { width: 1366, height: 768 } });
  await frames(page);

  // One pad answers the CPU visit: join, move focus to the CPU mode, answer,
  // own fighter confirm, a CPU opponent move, then its confirm into the arena
  // step with the previous opponent highlighted.
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await padPress(page, 0, 15);
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await padPress(page, 0, 15);
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await padPress(page, 0, 1);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await padPress(page, 0, 15);
  await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p2', 'cursor');
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await padPress(page, 0, 15);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');

  // The required device leaves before Start: seat recovery reopens, no pending
  // confirmation survives and no match starts.
  await page.evaluate(() => (window as unknown as PadsWindow).__pads.connect(0, false));
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('.versus-select-seat-p1')).toHaveAttribute('data-status', 'lost');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('.versus-fight')).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // Reconnecting and pressing South recovers the seat; no stale arena survives.
  await page.evaluate(() => (window as unknown as PadsWindow).__pads.connect(0, true));
  await frames(page);
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('.versus-select-seat-p1')).toHaveAttribute('data-status', 'choosing');
  await expect(page.locator('.versus-fight')).toHaveCount(0);

  // Reclaiming and confirming the human restores the preserved opponent and
  // the arena step. Start stays blocked until that human confirm (#803).
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'false');
  await padPress(page, 0, 1);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await padPress(page, 0, 14);
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p2', '');
  await padPress(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-lineup')).toContainText('Боксёр');
  await expect(page.locator('#arena-lineup')).toContainText('Рабочий');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('.versus-fight')).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // The fresh lineup reaches the explicitly selected arena; the old opponent
  // and the pre-disconnect choice never launch by themselves.
  await padPress(page, 0, 15);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await padPress(page, 0, 0);
  await waitArenaPaint(page, ALIASES.alley);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  expect(errors).toEqual([]);
});

test('touch CPU visit taps an arena, Back keeps the pick and Start resolves the Random row once', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch-enabled mobile project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openHost(page, { viewport: { width: 390, height: 844 } });
  // Enter the CPU visit by tap; every lobby and arena answer is a real touch.
  await page.locator('#versus-mode-cpu').tap();
  await expect(page.locator('#versus-arena-section')).toBeVisible();
  await expect(page.locator('.versus-select-dock')).toBeVisible();
  await expect(page.locator('#arena-start')).toBeDisabled();
  await page.locator('#versus-seat-p1').tap();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'touch');
  // A joined P1 finger previews an arena before either pick confirms.
  await page.locator('#arena-option-fixture-alley').tap();
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await page.locator('#versus-ready-p1').tap();
  await chooseCpuOpponent(page, 'worker', { touch: true });
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');

  await page.evaluate(() => {
    (window as unknown as FixtureWindow).proofVersusSelect.setRandom([0.75]);
  });
  await page.locator('#versus-edit-p2').tap();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('.versus-select-seat-p2')).toHaveAttribute('data-cpu', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  // CPU back reopened the CPU opponent edit; tapping a card applies it and keeps the arena highlight.
  await page.locator('#versus-card-worker').tap();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');

  await page.locator('#arena-option-random').tap();
  await expect(page.locator('#arena-preview-name')).toHaveText('Случайная арена');
  await expect(page.locator('#arena-random-art img')).toHaveCount(2);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).proofVersusSelect.randomCalls())).toBe(0);
  await page.locator('#arena-start').tap();
  await waitArenaPaint(page, ALIASES.alley);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).proofVersusSelect.randomCalls())).toBe(1);
  const painted = await arenaPixel(page);
  expect(painted!.b, 'Random resolved to the second eligible fixture and paints it').toBeGreaterThan(painted!.r + 40);
  expect(errors).toEqual([]);
});

test('Random preview and highlight never roll; Start rolls once and retry keeps the resolved arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pointer/keyboard route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openHost(page, { viewport: { width: 1366, height: 768 } });
  await picksTwo(page);
  await page.evaluate(() => {
    (window as unknown as FixtureWindow).proofVersusSelect.setRandom([0.75]);
  });
  await page.locator('#arena-option-random').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Случайная арена');
  await expect(page.locator('#arena-option-random')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-random-art img')).toHaveCount(2);
  await page.locator('#arena-option-fixture-yard').click();
  await page.locator('#arena-option-random').click();
  await page.locator('#arena-random-art img').first().focus().catch(() => undefined);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).proofVersusSelect.randomCalls())).toBe(0);

  // First full-plate request fails: the existing reload keeps the resolved ID
  // and no new random value is consumed on retry.
  let failFirst = true;
  await page.route('**/tests/fixtures/art/fixture-alley.png', async route => {
    if (failFirst) { failFirst = false; await route.abort(); return; }
    await route.continue();
  });
  await page.locator('#arena-start').click();
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).proofVersusSelect.randomCalls())).toBe(1);
  await expect(page.locator('#versus-retry')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', ALIASES.alley);
  await page.locator('#versus-retry').click();
  await waitArenaPaint(page, ALIASES.alley);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).proofVersusSelect.randomCalls())).toBe(1);
  const painted = await arenaPixel(page);
  expect(painted!.b).toBeGreaterThan(painted!.r + 40);
  expect(errors).toEqual([]);
});

test('load error keeps the arena on retry and the existing menu exit leaves cleanly', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'recovery route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let failPlate = true;
  await page.route('**/tests/fixtures/art/fixture-yard.png', route => failPlate ? route.abort() : route.continue());
  await openHost(page, { viewport: { width: 1280, height: 800 } });
  await picksCpu(page);
  await page.locator('#arena-option-fixture-yard').click();
  await page.locator('#arena-start').click();
  await expect(page.locator('#versus-retry')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#versus-error-quit')).toBeVisible();
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', ALIASES.yard);
  await expectReachable(page, '#versus-retry', 0);
  await expectReachable(page, '#versus-error-quit', 0);
  failPlate = false;
  await page.locator('#versus-retry').click();
  await waitArenaPaint(page, ALIASES.yard);
  const painted = await arenaPixel(page);
  expect(painted!.r).toBeGreaterThan(painted!.b + 40);

  // A second failure can use the existing menu exit.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#versus-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
  expect(errors).toEqual([]);
});

test('one eligible arena mouse commits wait for Start and never launch from the last card click', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'catalog variants on the desktop project');
  await openHost(page, { catalog: 'one', viewport: { width: 1280, height: 800 } });
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-card-officer').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
  await page.locator('#versus-card-animator').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
  await expect(page.locator('#arena-start')).toBeEnabled();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'officer-animator');
});

test('one eligible arena auto-launches; zero eligible shows the localized unavailable state with Back and Exit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'catalog variants on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await openHost(page, { catalog: 'one', viewport: { width: 1280, height: 800 } });
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await waitArenaPaint(page, ALIASES.yard);
  const onePixel = await arenaPixel(page);
  expect(onePixel!.r).toBeGreaterThan(onePixel!.b + 40);

  await openHost(page, { catalog: 'zero', viewport: { width: 390, height: 844 } });
  await picksTwo(page);
  await expect(page.locator('#arena-unavailable')).toBeVisible();
  await expect(page.locator('#arena-unavailable')).toContainText('Нет доступных арен');
  await expect(page.locator('#arena-start')).toHaveCount(0);
  await expectReachable(page, '#arena-back');
  await expectReachable(page, '#arena-exit');
  await page.locator('#arena-back').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-ready-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-ready-p2')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();
  // Confirm again with P1 repeated confirm key: no fight can start without an arena.
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-unavailable')).toBeVisible();
  await page.keyboard.press('KeyJ');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
  await expect(page.locator('.versus-fight')).toHaveCount(0);
  await page.locator('#arena-exit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
  expect(errors).toEqual([]);
});

test('unified two-human view mounts both selector groups, previews arenas before picks, keeps P1 browsing during P2 picks and reopens a fighter with arena retained', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard/pointer route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openHost(page, { catalog: 'two', viewport: { width: 1366, height: 768 } });
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await expect(page.locator('.versus-select-stage')).toBeVisible();
  await expect(page.locator('.versus-select-dock')).toBeVisible();
  await expect(page.locator('#versus-arena-section')).toBeVisible();
  await expect(page.locator('#arena-preview')).toBeVisible();
  await expect(page.locator('#arena-option-fixture-yard')).toBeVisible();
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный двор');
  await expect(page.locator('#arena-start')).toBeDisabled();
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');

  // Once P1 joins, the pointer previews an arena before any fighter pick confirms.
  await page.locator('#versus-seat-p1').click();
  await page.locator('#arena-option-fixture-alley').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'fixture-alley');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#arena-start')).toBeDisabled();

  // P1 locks their own fighter; P1 keyboard directions now browse the arena while P2 is still deciding.
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await page.keyboard.press('KeyD');
  await expect(page.locator('#arena-option-random')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Случайная арена');
  await page.keyboard.press('KeyA');
  await expect(page.locator('#arena-option-fixture-alley')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await page.keyboard.press('KeyJ');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // P2 joins, navigates their own roster and confirms; the last fighter confirm never starts the match.
  await page.locator('#versus-seat-p2').click();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('Numpad7');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('#arena-start')).toBeEnabled();

  // P2 keyboard input cannot move the arena or start; both selector groups stay mounted.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Numpad7');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('.versus-select-stage')).toBeVisible();
  await expect(page.locator('.versus-select-dock')).toBeVisible();
  await expect(page.locator('#versus-arena-section')).toBeVisible();

  // Reopening one fighter keeps the other valid pick and highlighted arena; Start stays gated.
  await page.locator('#versus-cancel-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-preview', 'fixture-alley');
  await expect(page.locator('#arena-start')).toBeDisabled();
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');

  // One explicit Start launches the previewed alley through the shared fight path.
  await page.locator('#arena-start').click();
  await waitArenaPaint(page, ALIASES.alley);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  const painted = await arenaPixel(page);
  expect(painted!.b, 'the previewed alley fixture paints in the launched fight').toBeGreaterThan(painted!.r + 40);
  expect(errors).toEqual([]);
});

test('unified CPU view previews the arena before picks, keeps pointer choice during picks, serves directions to the open pick and starts once', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard/pointer route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openHost(page, { catalog: 'two', viewport: { width: 1366, height: 768 } });
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('.versus-select-stage')).toBeVisible();
  await expect(page.locator('.versus-select-dock')).toBeVisible();
  await expect(page.locator('#versus-arena-section')).toBeVisible();
  await expect(page.locator('#arena-option-fixture-yard')).toBeVisible();
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный двор');
  await expect(page.locator('#arena-start')).toBeDisabled();

  await page.locator('#versus-seat-p1').click();
  await page.locator('#arena-option-fixture-alley').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-start')).toBeEnabled();
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#arena-start')).toBeDisabled();

  // Pointer arena choice remains usable during the CPU pick.
  await page.locator('#arena-option-fixture-yard').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '0');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный двор');

  // P1 keyboard directions serve the outstanding CPU opponent pick, not the arena.
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('KeyD');
  await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '0');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный двор');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');

  // Confirming the CPU opponent finishes the picks without launching.
  await page.keyboard.press('KeyJ');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('#arena-start')).toBeEnabled();
  await expect(page.locator('#arena-lineup')).toContainText('Участковый');

  // P2 keyboard group input cannot move the arena or Start now.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Numpad7');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '0');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('#versus-select')).toBeVisible();

  // P1 keyboard directions move the arena once both picks are ready; P1 Start launches once.
  await page.keyboard.press('KeyD');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '1');
  await expect(page.locator('#arena-preview-name')).toHaveText('Фикстурный переулок');
  await page.keyboard.press('KeyJ');
  await waitArenaPaint(page, ALIASES.alley);
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-officer');
  const painted = await arenaPixel(page);
  expect(painted!.b, 'the previewed alley paints in the CPU match').toBeGreaterThan(painted!.r + 40);
  expect(errors).toEqual([]);
});

test('layout matrix stacks portrait, keeps both selector rows below the panels, and keeps actions reachable', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix on the desktop project');
  test.setTimeout(120_000);
  const sizes = [
    { width: 320, height: 568, locale: 'ru' as const },
    { width: 390, height: 844, locale: 'en' as const },
    { width: 844, height: 390, locale: 'ru' as const },
    { width: 768, height: 1024, locale: 'ru' as const },
    { width: 1366, height: 768, locale: 'ru' as const },
    { width: 1920, height: 1080, locale: 'ru' as const },
  ];
  for (const size of sizes) {
    await openHost(page, { catalog: 'two', locale: size.locale, viewport: size });
    await picksCpu(page);
    await expect.poll(() => page.locator('#arena-preview > img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await expect(page.locator('.versus-select-stage')).toBeVisible();
    await expect(page.locator('.versus-select-dock')).toBeVisible();
    await expect(page.locator('#versus-arena-section')).toBeVisible();
    await expectReachable(page, '#arena-preview', 0);
    await expectReachable(page, '#arena-option-fixture-yard');
    await expect(page.locator('#arena-back')).toHaveCount(0);
    await expectReachable(page, '#arena-start-venue', 0);
    await expectReachable(page, '#arena-start');
    for (const selector of ['#arena-option-fixture-yard', '#arena-start-venue', '#arena-start', '#arena-preview-name', '#arena-lineup']) {
      const fontSize = await page.locator(selector).evaluate(element => parseFloat(getComputedStyle(element).fontSize));
      expect(fontSize, `${selector} text at ${size.width}x${size.height}`).toBeGreaterThanOrEqual(16);
    }
    const geometry = await page.evaluate(() => {
      const rect = (selector: string) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      };
      return {
        preview: rect('#arena-preview'),
        p1: rect('.versus-select-portrait-p1'),
        p2: rect('.versus-select-portrait-p2'),
        stage: rect('.versus-select-stage'),
        dock: rect('.versus-select-dock'),
        arena: rect('#versus-arena-section'),
        choices: rect('#arena-choices'),
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        width: innerWidth,
        height: innerHeight,
        title: document.querySelector('#versus-select h1')?.textContent ?? '',
        option: document.querySelector('#arena-option-fixture-yard')?.textContent ?? '',
        start: document.querySelector('#arena-start')?.textContent ?? '',
        venue: document.querySelector('#arena-start-venue')?.textContent ?? '',
        reason: document.querySelector('#arena-start-reason')?.textContent ?? '',
      };
    });
    expect(geometry.scrollWidth, `${size.width}x${size.height} no horizontal overflow`).toBeLessThanOrEqual(geometry.width);
    expect(geometry.scrollHeight, `${size.width}x${size.height} no vertical overflow`).toBeLessThanOrEqual(geometry.height);
    expect(geometry.dock.top, `${size.width}x${size.height} fighter row below the panels`).toBeGreaterThanOrEqual(geometry.stage.bottom - 1);
    expect(geometry.arena.top, `${size.width}x${size.height} arena row below the panels`).toBeGreaterThanOrEqual(geometry.stage.bottom - 1);
    if (size.width > size.height && size.height <= 520) {
      // Short landscape keeps the two compact selector rows side by side.
      expect(geometry.arena.left, `${size.width}x${size.height} arena row beside the fighter row`).toBeGreaterThanOrEqual(geometry.dock.right - 1);
    } else {
      expect(geometry.arena.top, `${size.width}x${size.height} arena row below the fighter row`).toBeGreaterThanOrEqual(geometry.dock.bottom - 1);
    }
    expect(geometry.choices.top, `${size.width}x${size.height} arena choices below the preview`).toBeGreaterThanOrEqual(geometry.preview.bottom - 1);
    if (size.height > size.width) {
      expect(geometry.p1.top, `${size.width}x${size.height} paired portraits below the preview`).toBeGreaterThanOrEqual(geometry.preview.bottom - 1);
      expect(geometry.p2.top, `${size.width}x${size.height} paired portraits aligned`).toBeCloseTo(geometry.p1.top, 0);
    } else {
      expect(geometry.p1.right, `${size.width}x${size.height} P1 panel frames the preview`).toBeLessThanOrEqual(geometry.preview.left + 1);
      expect(geometry.p2.left, `${size.width}x${size.height} P2 panel frames the preview`).toBeGreaterThanOrEqual(geometry.preview.right - 1);
    }
    if (size.locale === 'en') {
      expect(geometry.title).toBe('CHOOSE FIGHTERS');
      expect(geometry.option).toBe('Fixture Yard');
      expect(geometry.venue).toContain('Arena');
      expect(geometry.venue).toContain('Fixture Yard');
      expect(geometry.reason).toBe('');
      expect(geometry.start).toBe('START FIGHT');
    } else {
      expect(geometry.title).toBe('ВЫБОР БОЙЦОВ');
      expect(geometry.option).toBe('Фикстурный двор');
      expect(geometry.venue).toContain('Арена');
      expect(geometry.venue).toContain('Фикстурный двор');
      expect(geometry.reason).toBe('');
      expect(geometry.start).toBe('НАЧАТЬ БОЙ');
    }
  }
});

test('long arena lists scroll only inside the row; selection stays revealed and actions stay reachable', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix on the desktop project');
  test.setTimeout(120_000);
  for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await openHost(page, { catalog: 'many', viewport: size });
    await picksCpu(page);
    await expect(page.locator('#arena-choices button')).toHaveCount(9);
    const before = await page.evaluate(() => {
      const list = document.querySelector('#arena-choices')!;
      return { scrollLeft: list.scrollLeft, listScroll: list.scrollWidth, listClient: list.clientWidth };
    });
    expect(before.listScroll, `${size.width}x${size.height} row has its own scroll range`).toBeGreaterThan(before.listClient);
    await expect(page.locator('#arena-back')).toHaveCount(0);
    await expectReachable(page, '#arena-start-venue', 0);
    await expectReachable(page, '#arena-start');

    // P1 keyboard wraps from the first entry to the final Random row; the row
    // scrolls inside itself and the selected thumbnail is fully revealed and focused.
    await page.keyboard.press('KeyA');
    await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '8');
    await expect(page.locator('#arena-option-random')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#arena-preview-name')).toHaveText('Случайная арена');
    await expect.poll(() => page.locator('#arena-choices').evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as unknown as FixtureWindow).proofVersusSelect.randomCalls())).toBe(0);
    const randomRevealed = await page.locator('#arena-option-random').evaluate((element) => {
      const list = element.closest('#arena-choices')!;
      const box = list.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return {
        focused: document.activeElement === element,
        inside: rect.left >= box.left - 1 && rect.right <= box.right + 1 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1,
        hit: !!hit && (hit === element || element.contains(hit)),
      };
    });
    expect(randomRevealed, `${size.width}x${size.height} Random row revealed`).toEqual({ focused: true, inside: true, hit: true });

    await page.keyboard.press('KeyA');
    await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '7');
    await expect(page.locator('#arena-option-fixture-long-six')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#arena-preview-name')).toHaveText('Длинная арена шесть');
    const longRevealed = await page.locator('#arena-option-fixture-long-six').evaluate((element) => {
      const box = element.closest('#arena-choices')!.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return rect.left >= box.left - 1 && rect.right <= box.right + 1;
    });
    expect(longRevealed, `${size.width}x${size.height} long selected arena revealed`).toBe(true);
    await expectReachable(page, '#arena-preview', 0);
    await expect(page.locator('#arena-back')).toHaveCount(0);
    await expectReachable(page, '#arena-start-venue', 0);
    await expect(page.locator('#arena-start-venue')).toContainText('Длинная арена шесть');
    await expectReachable(page, '#arena-start');
    expect(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, document.documentElement.scrollHeight <= innerHeight]).then(v => v)).toEqual([true, true]);
  }
});

test('rotation and 200% zoom keep the arena step reachable and focused', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix on the desktop project');
  test.setTimeout(120_000);

  await openHost(page, { catalog: 'two', viewport: { width: 390, height: 844 } });
  await picksCpu(page);
  const stacked = await page.evaluate(() => {
    const preview = document.querySelector('#arena-preview')!.getBoundingClientRect();
    const choices = document.querySelector('#arena-choices')!.getBoundingClientRect();
    return choices.top >= preview.bottom - 1;
  });
  expect(stacked).toBe(true);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(() => page.evaluate(() => {
    const preview = document.querySelector('#arena-preview')!.getBoundingClientRect();
    const p1 = document.querySelector('.versus-select-portrait-p1')!.getBoundingClientRect();
    const p2 = document.querySelector('.versus-select-portrait-p2')!.getBoundingClientRect();
    const choices = document.querySelector('#arena-choices')!.getBoundingClientRect();
    return choices.top >= preview.bottom - 1 && p1.right <= preview.left + 1 && p2.left >= preview.right - 1;
  })).toBe(true);
  await expect(page.locator('#arena-back')).toHaveCount(0);
  await expectReachable(page, '#arena-start-venue', 0);
  await expectReachable(page, '#arena-start');
  await expect(page.locator('#arena-option-fixture-yard')).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#arena-back')).toHaveCount(0);
  await expectReachable(page, '#arena-start-venue', 0);
  await expectReachable(page, '#arena-start');

  // 195×422 is the 390×844 CSS viewport at 200% zoom; the narrow reflow keeps
  // readable art and full labels, scrolls vertically when needed and never
  // overflows horizontally. Every control is reachable after scrolling.
  await openHost(page, { catalog: 'two', viewport: { width: 195, height: 422 } });
  await picksCpu(page);
  for (const [selector, minSize] of [
    ['#arena-preview', 0], ['#arena-option-fixture-yard', 44], ['#arena-start-venue', 0], ['#arena-start', 44], ['#versus-exit', 44],
  ] as const) {
    await page.locator(selector).evaluate(element => element.scrollIntoView({ block: 'center', inline: 'center' }));
    await page.waitForTimeout(40);
    await expectReachable(page, selector, minSize);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow at 200% zoom').toBe(true);

  // 683×384 is the desktop 1366×768 viewport at 200% zoom.
  await openHost(page, { catalog: 'two', viewport: { width: 683, height: 384 } });
  await picksCpu(page);
  await expectReachable(page, '#arena-preview', 0);
  await expect(page.locator('#arena-back')).toHaveCount(0);
  await expectReachable(page, '#arena-start-venue', 0);
  await expectReachable(page, '#arena-start');
  expect(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, document.documentElement.scrollHeight <= innerHeight])).toEqual([true, true]);

  // Root text enlargement keeps the hidden help at 200% and the controls reachable.
  await openHost(page, { catalog: 'two', viewport: { width: 390, height: 844 } });
  await picksCpu(page);
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
  await expect(page.locator('.versus-select-help').last()).toHaveText('Игрок 1 выбирает арену и подтверждает бой. Escape или «Изменить» возвращает к бойцу.');
  await expect(page.locator('#arena-back')).toHaveCount(0);
  await expectReachable(page, '#arena-start-venue', 0);
  await expectReachable(page, '#arena-start');
});

test('rematch keeps the selected arena art and reselect lets a new pick change it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'full match route on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
    }));
  });
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await pinRoundSeed(page);
  await page.goto(proofBase('two'));
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await picksCpu(page);
  await page.locator('#arena-option-fixture-alley').click();
  await page.locator('#arena-start').click();
  await waitArenaPaint(page, ALIASES.alley);
  await page.clock.runFor(3600);
  await waitFighting(page);
  expect((await arenaPixel(page))!.b).toBeGreaterThan((await arenaPixel(page))!.r + 40);

  const finishMatch = async (): Promise<void> => {
    const host = page.locator('.versus-fight');
    const result = page.locator('#versus-result');
    const firstLaunch = Number(await host.getAttribute('data-launch'));
    await driveToKnockout(page);
    await waitNextLaunch(page, String(firstLaunch + 1));
    await waitFighting(page);
    await driveToKnockout(page);
    // A split score requires a deciding round before rematch becomes available.
    for (let i = 0; i < 200 && await result.isHidden(); i++) {
      if (await host.getAttribute('data-launch') === String(firstLaunch + 2)) {
        await waitFighting(page);
        await driveToKnockout(page);
        break;
      }
      await page.clock.runFor(50);
    }
    for (let i = 0; i < 200 && await result.isHidden(); i++) await page.clock.runFor(50);
    await expect(result).toBeVisible();
  };

  await finishMatch();
  await page.locator('#versus-rematch').click();
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', ALIASES.alley);
  await expect(page.locator('#arena')).toHaveAttribute('data-arena', ALIASES.alley);
  await waitFighting(page);
  const rematchPixel = await arenaPixel(page);
  expect(rematchPixel!.b, 'rematch reuses the alley art').toBeGreaterThan(rematchPixel!.r + 40);

  await finishMatch();
  await page.locator('#versus-reselect').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await picksCpu(page);
  await page.locator('#arena-option-fixture-yard').click();
  await page.locator('#arena-start').click();
  await waitArenaPaint(page, ALIASES.yard);
  const changed = await arenaPixel(page);
  expect(changed!.r, 'a fresh pick changes the arena art').toBeGreaterThan(changed!.b + 40);
  expect(errors).toEqual([]);
});
