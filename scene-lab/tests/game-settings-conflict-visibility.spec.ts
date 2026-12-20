import { expect, test, type Locator, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';
import { skipIntro } from './cutscene-input.ts';
import { readCommittedSettingsJson } from './settings-storage.ts';
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2, type KeyboardProfile } from '../src/game/controls.ts';

const gameUrl = `${harness.previewBase}/game.html`;
const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;

type StoredKeyboard = { p1: KeyboardProfile; p2: KeyboardProfile };
const storedKeyboard = async (page: Page): Promise<StoredKeyboard> =>
  JSON.parse(await readCommittedSettingsJson(page)).controls.keyboard as StoredKeyboard;

/** Opens Settings → Controls → P1 Keyboard at an explicit viewport size. */
async function openControls(page: Page, width: number, height: number, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  await page.setViewportSize({ width, height });
  // The cancel path never writes, so the default snapshot is seeded to prove
  // the bindings survive it unchanged.
  await page.addInitScript((saved) => localStorage.setItem('mu-boxer.settings', saved), JSON.stringify({
    version: 1,
    locale,
    soundEnabled: true,
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: { keyboard: { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 } },
  }));
  await page.goto(gameUrl);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  if (locale === 'en') {
    await page.locator('#settings').click();
    await page.locator('#settings-tab-game').click();
    await page.locator('#settings-lang-en').click();
    await page.locator('#settings-tab-controls').click();
  } else {
    await page.locator('#settings').click();
    await page.locator('#settings-tab-controls').click();
  }
  await expect(page.locator('#settings-panel-controls')).toBeVisible();
  await expect(page.locator('#settings-key-p1-light')).toHaveText('J');
}

/**
 * The acceptance contract for one decision: fully inside the viewport, its full
 * box inside the panel's visible clip, and its center hit-testing to the button
 * itself — the pre-fix failure was a clipped box whose center landed on the
 * background, so a plain visibility check cannot catch it.
 */
async function expectDecisionReachable(page: Page, decision: Locator): Promise<void> {
  await expect(decision).toBeVisible();
  const box = await decision.boundingBox();
  expect(box, 'decision has a rendered box').not.toBeNull();
  const view = page.viewportSize()!;
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(view.height + 1);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(view.width + 1);
  const id = await decision.getAttribute('id');
  expect(id, 'decision carries its id').not.toBeNull();
  const center = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  const hit = await page.evaluate(([elementId, cx, cy]) => {
    const button = document.getElementById(elementId);
    const target = document.elementFromPoint(cx, cy);
    return !!button && !!target && (target === button || button.contains(target));
  }, [id!, center.x, center.y] as const);
  expect(hit, `${id} center must hit-test to the button itself`).toBe(true);
}

/** Arms the real pending conflict from the issue: P1 Light versus the top-row 1 of P2 Light. */
async function armLightConflict(page: Page): Promise<void> {
  await page.locator('#settings-key-p1-light').click();
  await page.keyboard.press('Digit1');
  await expect(page.locator('#settings-controls-conflict')).toContainText('1');
  await expect(page.locator('#settings-controls-decisions')).toBeVisible();
}

for (const [width, height] of [[1024, 600], [1366, 768]] as const) {
  test(`the pending conflict reveals both decisions in place at ${width}×${height} and the override lands`, async ({ page }, info) => {
    test.skip(info.project.name === 'mobile', 'desktop keyboard route');
    await openControls(page, width, height);

    await armLightConflict(page);
    await expect(page.locator('#settings-controls-conflict')).toContainText('Игрок 2');
    await expect(page.locator('#settings-controls-conflict')).toContainText('Лёгкий удар');
    // Focus leaves the old binding for the first valid decision, and both
    // decisions answer a click with no manual scroll in between.
    await expect(page.locator('#settings-controls-override')).toBeFocused();
    await expectDecisionReachable(page, page.locator('#settings-controls-override'));
    await expectDecisionReachable(page, page.locator('#settings-controls-cancel'));

    await page.locator('#settings-controls-override').click();
    await expect(page.locator('#settings-key-p1-light')).toHaveText('1');
    await expect.poll(async () => (await storedKeyboard(page)).p1.light).toEqual(['Digit1']);
    await expect.poll(async () => (await storedKeyboard(page)).p2.light).toEqual(['Numpad7']);
  });
}

test('keyboard walks to both decisions and Escape cancel keeps both bindings at 1024×600', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await openControls(page, 1024, 600);

  // Tab walks Override → Cancel; Enter activates the cancel in place.
  await armLightConflict(page);
  await expect(page.locator('#settings-controls-override')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#settings-controls-cancel')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#settings-controls-decisions')).toHaveCount(0);
  await expect(page.locator('#settings-key-p1-light')).toHaveText('J', { timeout: 2_000 });
  await expect.poll(async () => (await storedKeyboard(page)).p1.light).toEqual(DEFAULT_KEYBOARD_P1.light);
  await expect.poll(async () => (await storedKeyboard(page)).p2.light).toEqual(DEFAULT_KEYBOARD_P2.light);

  // Escape cancels the pending decision first and stays on the screen; the
  // next Escape leaves, so the screen-level path is not swallowed.
  await armLightConflict(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-controls-decisions')).toHaveCount(0);
  await expect(page.locator('#settings-screen')).toBeVisible();
  await expect.poll(async () => (await storedKeyboard(page)).p1.light).toEqual(DEFAULT_KEYBOARD_P1.light);
  await expect.poll(async () => (await storedKeyboard(page)).p2.light).toEqual(DEFAULT_KEYBOARD_P2.light);
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
});

test('the EN pending conflict reveals the same decisions at 1024×600', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await openControls(page, 1024, 600, 'en');

  await armLightConflict(page);
  await expect(page.locator('#settings-controls-conflict')).toContainText('Light strike');
  await expect(page.locator('#settings-controls-conflict')).toContainText('Player 2');
  await expect(page.locator('#settings-controls-override')).toBeFocused();
  await expectDecisionReachable(page, page.locator('#settings-controls-override'));
  await expectDecisionReachable(page, page.locator('#settings-controls-cancel'));
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-controls-decisions')).toHaveCount(0);
  await expect(page.locator('#settings-screen')).toBeVisible();
});

test('the non-overridable conflict reveals only Cancel and keeps the holder key at 1024×600', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await openControls(page, 1024, 600);

  // Observation setup: P1 takes Digit5, P2 block falls back to Numpad5 alone.
  await page.locator('#settings-key-p1-block').click();
  await page.keyboard.press('Digit5');
  await expect(page.locator('#settings-controls-override')).toBeFocused();
  await page.locator('#settings-controls-override').click();
  await expect(page.locator('#settings-key-p1-block')).toHaveText('5');
  await expect.poll(async () => (await storedKeyboard(page)).p2.block).toEqual(['Numpad5']);

  // Taking Numpad5 would empty P2 block: the override is refused, Cancel is the
  // only decision, focus lands there and both cancel paths keep the bindings.
  await page.locator('#settings-key-p1-block').click();
  await page.keyboard.press('Numpad5');
  await expect(page.locator('#settings-controls-conflict')).toContainText('без единой клавиши');
  await expect(page.locator('#settings-controls-override')).toBeHidden();
  await expect(page.locator('#settings-controls-cancel')).toBeFocused();
  await expectDecisionReachable(page, page.locator('#settings-controls-cancel'));
  await page.locator('#settings-controls-cancel').click();
  await expect(page.locator('#settings-key-p1-block')).toHaveText('5', { timeout: 2_000 });
  await expect.poll(async () => (await storedKeyboard(page)).p2.block).toEqual(['Numpad5']);

  await page.locator('#settings-key-p1-block').click();
  await page.keyboard.press('Numpad5');
  await expect(page.locator('#settings-controls-conflict')).toContainText('без единой клавиши');
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-controls-decisions')).toHaveCount(0);
  await expect(page.locator('#settings-screen')).toBeVisible();
  await expect.poll(async () => (await storedKeyboard(page)).p2.block).toEqual(['Numpad5']);
  expect((await storedKeyboard(page)).p1.block).toEqual(['Digit5']);
});

test('the story pause settings reveal the decisions on the short landscape host at 844×390', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop story pause route');
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1,
      locale: 'ru',
      soundEnabled: true,
      difficulty: 'warmup',
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'worker' }));
  });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  const arena = page.locator('#arena');
  await page.locator('#continue').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(2000);

  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await page.locator('#fight-settings-toggle').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.locator('#settings-tab-controls').click();
  await expect(page.locator('#settings-key-p1-light')).toHaveText('J');

  await armLightConflict(page);
  await expect(page.locator('#settings-controls-override')).toBeFocused();
  await expectDecisionReachable(page, page.locator('#settings-controls-override'));
  await expectDecisionReachable(page, page.locator('#settings-controls-cancel'));

  // Escape cancels the decision, the pause settings stay; the next Escape
  // returns to the pause card and the same paused fight resumes.
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-controls-decisions')).toHaveCount(0);
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
});
