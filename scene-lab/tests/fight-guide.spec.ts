import { pinRoundSeed } from './round-seed.ts';
import { expect, test, type Page } from '@playwright/test';
import { installPad, press, selectPad, type PadWindow } from './gamepad-helpers.ts';

const isMobile = () => test.info().project.name === 'mobile';

interface LiveState { [key: string]: string }

/** Significant fields of the live fight; the guide must leave every one untouched. */
async function liveState(page: Page): Promise<LiveState> {
  return page.evaluate(() => {
    const arena = document.querySelector('#arena') as HTMLCanvasElement;
    const pick = (key: string) => arena.getAttribute(`data-${key}`) ?? '';
    return {
      phase: pick('phase'), time: pick('time'), remaining: document.querySelector('#timer')!.textContent ?? '',
      playerX: pick('player-x'), workerX: pick('worker-x'), playerFacing: pick('player-facing'),
      playerAction: pick('player-action'), playerActionTime: pick('player-action-time'),
      playerReaction: pick('player-reaction'), playerHp: document.querySelector('#player-hp')!.textContent ?? '',
      workerHp: document.querySelector('#worker-hp')!.textContent ?? '',
      combo: pick('combo'), buffered: pick('buffered'), aiIntent: pick('ai-intent'),
    };
  });
}

async function startFight(page: Page, training = false): Promise<void> {
  await pinRoundSeed(page);
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20000 });
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  if (training) await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

const step = async (page: Page) => Number(await page.locator('#guide-preview').getAttribute('data-step'));

/** Category tabs hide the other catalogs; the row click still happens inside the list.
 *  The compact sheet shows one pane at a time, so a picker returns to the catalog first. */
async function chooseMove(page: Page, group: string, name: string): Promise<void> {
  const catalog = page.locator('#guide-catalog');
  if (await catalog.isVisible()) await catalog.click();
  await page.locator('#guide-groups').getByRole('button', { name: group, exact: true }).click();
  await page.locator('#guide-list').getByRole('button', { name }).click();
}

test('the pause guide opens from a running fight and leaves the live state untouched', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await startFight(page);
  await page.clock.runFor(600);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  const before = await liveState(page);

  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await expect(page.locator('#pause-card')).toBeHidden();
  const entry = page.locator('#guide-card');
  await expect(entry).toHaveAttribute('data-device', isMobile() ? 'touch' : 'keyboard');
  await expect(entry).toHaveAttribute('data-entry', 'jab');
  await expect(entry).toHaveAttribute('data-group', 'punches');
  await expect(page.locator('#guide-list .guide-item')).toHaveCount(11);
  await expect(entry).not.toContainText('MOVES-B');
  await expect(page.locator('#guide-name')).toHaveText('Джеб');
  await expect(page.locator('#guide-command')).toHaveText(isMobile() ? 'УДАР' : 'J');
  await expect(entry).toHaveAttribute('data-facing', '1');
  await expect(page.locator('#guide-legend')).toContainText('вперёд →');

  // The preview plays its isolated scene without moving the live fight.
  await page.clock.runFor(250);
  const first = await step(page);
  await page.clock.runFor(250);
  expect(await step(page)).toBeGreaterThan(first);

  await chooseMove(page, 'Ноги', 'Подсечка с опорой');
  await expect(entry).toHaveAttribute('data-entry', 'crouchSweep');
  await expect(page.locator('#guide-command')).toHaveText(isMobile() ? '↓ + ← + ПЕРЕДНЯЯ НОГА' : '↓ + ← + N');
  await expect(page.locator('#guide-command .guide-op-and')).toHaveCount(2);
  await expect(page.locator('#guide-command .guide-key')).toHaveCount(3);
  await chooseMove(page, 'Серии', 'Тройка: две руки и боковой');
  await expect(entry).toHaveAttribute('data-entry', 'series');
  await chooseMove(page, 'Защита', 'Блок');
  await expect(entry).toHaveAttribute('data-entry', 'block');
  await expect(page.locator('#guide-command')).toContainText(isMobile() ? 'или' : 'или');

  // Escape closes only the guide: the fight is still paused with the same state.
  await page.keyboard.press('Escape');
  await expect(page.locator('#guide-card')).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  expect(await liveState(page)).toEqual(before);

  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(400);
  const resumed = await liveState(page);
  expect(Number(resumed.time)).toBeGreaterThan(Number(before.time));
  expect(resumed.playerHp).toBe(before.playerHp);
  expect(resumed.workerHp).toBe(before.workerHp);
  expect(errors).toEqual([]);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`guide-resumed-${info.project.name}.png`) });
});

test('a held attack button stays silent through the guide, close and resume', async ({ page }) => {
  await startFight(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await page.keyboard.down('j');
  await page.keyboard.press('Escape');
  await expect(page.locator('#guide-card')).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(400);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', '');
  await page.keyboard.up('j');
});

test('after the heel-slide throw the recipes and legend follow the new side', async ({ page }) => {
  test.setTimeout(120_000);
  const num = async (key: string) => Number(await page.locator('#arena').getAttribute(`data-${key}`));
  await startFight(page, true);
  const transfer = page.locator('#arena');
  await page.keyboard.down('d');
  for (let i = 0; i < 40 && Math.abs(await num('worker-x') - await num('player-x')) > 220; i++) {
    await page.clock.runFor(80);
  }
  await page.keyboard.up('d');
  for (let i = 0; i < 40 && !await transfer.getAttribute('data-transfer'); i++) {
    await page.keyboard.press('a');
    await page.clock.runFor(45);
    await page.keyboard.press('d');
    await page.clock.runFor(45);
    await page.keyboard.press('n');
    await page.clock.runFor(500);
  }
  await page.clock.runFor(1500);
  await expect(transfer).toHaveAttribute('data-player-facing', '-1');
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  const entry = page.locator('#guide-card');
  await expect(entry).toHaveAttribute('data-facing', '-1');
  await chooseMove(page, 'Ноги', 'Подсечка с опорой');
  await expect(page.locator('#guide-command')).toHaveText(isMobile() ? '↓ + → + ПЕРЕДНЯЯ НОГА' : '↓ + → + N');
  await expect(page.locator('#guide-legend')).toContainText('вперёд ←');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
});

test('the pad opens the guide, moves the selection and East returns to the pause', async ({ page }, info) => {
  test.skip(isMobile(), 'desktop pad mechanics');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await startFight(page);
  await selectPad(page);
  await expect(page.locator('#arena')).toHaveAttribute('data-pad', 'ready');

  await press(page, 9);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#resume')).toBeFocused();
  await press(page, 13);
  await expect(page.locator('#pause-guide')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#guide-card')).toBeVisible();
  await expect(page.locator('#guide-card')).toHaveAttribute('data-device', 'pad');
  await expect(page.locator('#guide-command')).toHaveText('A/×');

  await press(page, 13);
  await press(page, 0);
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', 'cross');
  await expect(page.locator('#guide-command')).toHaveText('A/× → A/×');
  // The compact sheet: a pick flips to the detail pane, South there returns to the list.
  await expect(page.locator('#guide-list')).toBeHidden();
  await expect(page.locator('#guide-catalog')).toBeVisible();
  await press(page, 0);
  await expect(page.locator('#guide-list')).toBeVisible();
  await expect(page.locator('#guide-catalog')).toBeHidden();
  await press(page, 13);
  await press(page, 0);
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', 'heavy');
  await expect(page.locator('#guide-list')).toBeHidden();

  // East is "back" inside the guide and never resumes the fight on its own.
  await press(page, 1);
  await expect(page.locator('#guide-card')).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');

  // A South press held in the guide stays silent after the resume.
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
  await press(page, 9);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(400);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', '');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, false));
  expect(errors).toEqual([]);
  await press(page, 9);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await page.locator('#guide-card').screenshot({ path: info.outputPath('guide-pad.png') });
});

test('a broken preview keeps the texts and the exit reachable', async ({ page }) => {
  await startFight(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.evaluate(() => {
    const canvas = document.querySelector('#guide-preview') as HTMLCanvasElement;
    Object.defineProperty(canvas, 'getContext', { value: () => null, configurable: true });
  });
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await expect(page.locator('#guide-preview')).toHaveAttribute('data-preview', 'error');
  await expect(page.locator('#guide-name')).toHaveText('Джеб');
  await expect(page.locator('#guide-command')).toHaveText(isMobile() ? 'УДАР' : 'J');
  // A second selection keeps the fallback note and the texts, not a blank frame.
  // The compact sheet shows the detail pane only after a pick, where the note lives.
  await page.locator('#guide-list .guide-item[data-id="cross"]').click();
  await expect(page.locator('#guide-preview')).toHaveAttribute('data-preview', 'error');
  await expect(page.locator('#guide-preview-note')).toBeVisible();
  await expect(page.locator('#guide-name')).toHaveText('Второй лёгкий');
  await page.locator('#guide-back').click();
  await expect(page.locator('#guide-card')).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
});

test('the language switch from the pause card opens the guide in the new locale', async ({ page }) => {
  await startFight(page);
  // The full-screen guide owns the viewport, so the toolbar switch happens from the pause card.
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#fight-lang-en').click();
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await expect(page.locator('#guide-name')).toHaveText('Jab');
  await expect(page.locator('#guide-back')).toHaveText('Back to pause');
  await expect(page.locator('#guide-legend')).toContainText('forward is →');
  await chooseMove(page, 'Kicks', 'Propped sweep');
  await expect(page.locator('#guide-command')).toHaveText(isMobile() ? '↓ + ← + FRONT LEG' : '↓ + ← + N');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#pause-card h2')).toHaveText('Paused');

  await page.locator('#fight-lang-ru').click();
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-name')).toHaveText('Подсечка с опорой');
  await expect(page.locator('#guide-back')).toHaveText('Назад к паузе');
  await expect(page.locator('#guide-groups').getByRole('button', { name: 'Ноги', exact: true })).toBeVisible();
});

test('an open guide re-renders in place when the locale changes', async ({ page }) => {
  await startFight(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-name')).toHaveText('Джеб');
  // The full-screen layer covers the toolbar; the locale event is exercised directly.
  await page.evaluate(() => (document.querySelector('#fight-lang-en') as HTMLElement).click());
  await expect(page.locator('#guide-name')).toHaveText('Jab');
  await expect(page.locator('#guide-back')).toHaveText('Back to pause');
  await expect(page.locator('#guide-groups').getByRole('button', { name: 'Punches', exact: true })).toBeVisible();
  await expect(page.locator('#guide-list .guide-item[data-id="jab"]')).toBeVisible();
  await page.evaluate(() => (document.querySelector('#fight-lang-ru') as HTMLElement).click());
  await expect(page.locator('#guide-name')).toHaveText('Джеб');
});

test('keyboard moves focus without selecting, Space only toggles the preview, categories keep a visible row', async ({ page }, info) => {
  await startFight(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  const punches = page.locator('#guide-list .guide-item');
  await expect(punches).toHaveCount(11);
  await expect(punches.first()).toBeFocused();
  const commands = await page.locator('#guide-list .guide-item-command').allTextContents();
  expect(commands.every(text => text.trim().length > 0)).toBe(true);
  await page.locator('#guide-card').screenshot({ path: info.outputPath('guide-wide-ru.png') });

  await page.keyboard.press('ArrowDown');
  await expect(punches.nth(1)).toBeFocused();
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', 'jab');
  await page.evaluate(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'ArrowDown', code: 'ArrowDown', repeat: true, bubbles: true, cancelable: true,
    }));
  });
  await expect(punches.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', 'cross');
  await expect(page.locator('#guide-command .guide-op-then')).toHaveCount(1);

  await page.keyboard.press('ArrowUp');
  await expect(punches.first()).toBeFocused();
  await page.clock.runFor(250);
  const playing = await step(page);
  await page.keyboard.press('Space');
  const paused = await page.locator('#guide-play').getAttribute('aria-pressed');
  await page.clock.runFor(400);
  expect(await step(page)).toBe(playing);
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', 'cross');
  await page.evaluate(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {
      key: ' ', code: 'Space', repeat: true, bubbles: true, cancelable: true,
    }));
  });
  await expect(page.locator('#guide-play')).toHaveAttribute('aria-pressed', paused ?? 'false');
  await page.keyboard.press('Space');
  await page.clock.runFor(250);
  expect(await step(page)).toBeGreaterThan(playing);

  await chooseMove(page, 'Защита', 'Блок');
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', 'block');
  await expect(page.locator('#guide-list .guide-item[aria-current="true"]')).toBeFocused();
  await page.locator('#guide-groups').getByRole('button', { name: 'Руки', exact: true }).click();
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', 'jab');
  await expect(punches.first()).toBeFocused();
  await page.locator('#guide-list .guide-item').last().focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#guide-play')).toBeFocused();

  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    const box = await page.locator('#guide-back').boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    const viewport = page.viewportSize()!;
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      card: document.querySelector('#guide-card')!.scrollWidth - document.querySelector('#guide-card')!.clientWidth,
    }));
    expect(overflow.page).toBeLessThanOrEqual(1);
    expect(overflow.card).toBeLessThanOrEqual(1);
    await expect(page.locator('#guide-back')).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
});

test('reduced motion opens a stopped preview that can still be stepped', async ({ page }) => {  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startFight(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-play')).toHaveAttribute('aria-pressed', 'false');
  await page.clock.runFor(400);
  expect(await step(page)).toBe(0);
  // The compact sheet shows the transport in the detail pane, reached by a real pick.
  await page.locator('#guide-list .guide-item').first().click();
  await page.locator('#guide-next').click();
  expect(await step(page)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
});

test('the compact sheet flips catalog and detail panes and keeps every kick reachable', async ({ page }) => {
  await startFight(page);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#pause-guide').click();
  const card = page.locator('#guide-card');
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-view', 'catalog');
  await expect(page.locator('#guide-list')).toBeVisible();
  await expect(page.locator('#guide-name')).toBeHidden();

  // Keyboard walks the visible kicks inside the list's own scroll area.
  await page.locator('#guide-groups').getByRole('button', { name: 'Ноги', exact: true }).click();
  const kicks = page.locator('#guide-list .guide-item');
  await expect(kicks).toHaveCount(6);
  await expect(kicks.first()).toBeFocused();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await expect(kicks.last()).toBeFocused();
  const insideList = await page.evaluate(() => {
    const list = document.querySelector('#guide-list')!;
    const row = document.activeElement!.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    return row.top >= box.top - 1 && row.bottom <= box.bottom + 1;
  });
  expect(insideList).toBe(true);
  await page.keyboard.press('Enter');
  await expect(card).toHaveAttribute('data-view', 'detail');
  await expect(card).toHaveAttribute('data-entry', 'heelSlide');
  await expect(page.locator('#guide-list')).toBeHidden();
  await expect(page.locator('#guide-name')).toBeVisible();
  await expect(page.locator('#guide-move-pos')).toHaveText('6/6');

  // The strip wraps inside the group and the preview stays on the screen.
  await page.locator('#guide-move-next').click();
  await expect(card).toHaveAttribute('data-entry', 'leadKick');
  await expect(page.locator('#guide-move-pos')).toHaveText('1/6');
  const stageBox = await page.locator('.guide-stage').boundingBox();
  expect(stageBox!.y).toBeGreaterThanOrEqual(0);
  expect(stageBox!.y + stageBox!.height).toBeLessThanOrEqual(844);

  // The catalog button brings the list back on the same selection.
  await page.locator('#guide-catalog').click();
  await expect(card).toHaveAttribute('data-view', 'catalog');
  await expect(page.locator('#guide-list')).toBeVisible();
  await expect(page.locator('#guide-list .guide-item[aria-current="true"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();

  // Rotating an open sheet keeps the side-by-side detail inside the viewport.
  await page.locator('#pause-guide').click();
  await page.locator('#guide-list .guide-item').first().click();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(card).toHaveAttribute('data-view', 'detail');
  for (const selector of ['.guide-stage', '#guide-name', '#guide-command', '#guide-use', '#guide-back', '#guide-move-pos']) {
    const box = await page.locator(selector).boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(390);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(844);
  }
  const stage = await page.locator('.guide-stage').boundingBox();
  const name = await page.locator('#guide-name').boundingBox();
  expect(stage!.x + stage!.width).toBeLessThanOrEqual(name!.x + 1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
});

test('the wide spread keeps all eleven punch rows on one reachable list', async ({ page }, info) => {
  test.skip(isMobile(), 'desktop catalog geometry');
  await startFight(page);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  const rows = page.locator('#guide-list .guide-item');
  await expect(rows).toHaveCount(11);
  const listBox = await page.locator('#guide-list').boundingBox();
  const footBox = await page.locator('.guide-foot').boundingBox();
  expect(listBox!.y + listBox!.height).toBeLessThanOrEqual(footBox!.y + 1);
  // Real clicks on the first and the last row; the selection stays visible.
  await rows.first().click();
  await expect(rows.first()).toBeFocused();
  await rows.last().click();
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', 'counter');
  await expect(page.locator('#guide-move-pos')).toHaveText('11/11');
  await expect(rows.last()).toBeFocused();
  const lastBox = await rows.last().boundingBox();
  expect(lastBox!.y).toBeGreaterThanOrEqual(listBox!.y - 1);
  expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(listBox!.y + listBox!.height + 1);
  await page.locator('#guide-card').screenshot({ path: info.outputPath('guide-catalog-1366.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
});

/**
 * The sticky DEV row follows the guide in DOM order. While the guide is open
 * it must not intercept the spread's exit or remain in the viewport hit layer;
 * closing the guide returns the full Training editor to its original state.
 */
for (const [width, height] of [[1366, 768], [1024, 600]] as const) {
  test(`the open guide owns the viewport over an open Training editor at ${width}x${height}`, async ({ page }) => {
    test.skip(isMobile(), 'desktop pointer geometry');
    await page.setViewportSize({ width, height });
    await startFight(page);
    const training = page.locator('#training-mode');
    const panel = page.locator('#training-panel');
    await training.check();
    await expect(training).toBeChecked();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveJSProperty('open', true);

    await page.locator('#arena').focus();
    await page.keyboard.press('Escape');
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
    await page.locator('#pause-guide').click();
    const card = page.locator('#guide-card');
    await expect(card).toBeVisible();

    const reachable = await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>('#guide-back')!;
      const r = button.getBoundingClientRect();
      const xs = [r.left + 2, r.left + r.width / 2, r.right - 2];
      const ys = [r.top + 2, r.top + r.height / 2, r.bottom - 2];
      const points = xs.flatMap(x => ys.map(y => {
        const hit = document.elementFromPoint(x, y);
        return {
          x, y,
          own: hit === button || (!!hit && button.contains(hit)),
          node: hit ? `${hit.tagName}#${hit.id}.${hit.className}` : null,
        };
      }));
      return {
        onScreen: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        points,
        extrasHidden: getComputedStyle(document.querySelector('.fight-extras')!).visibility === 'hidden',
      };
    });
    expect(reachable.onScreen).toBe(true);
    expect(reachable.points.every(point => point.own), JSON.stringify(reachable.points)).toBe(true);
    expect(reachable.extrasHidden).toBe(true);

    // Real pointer click: the guide closes and the paused Training editor stays active.
    await page.locator('#guide-back').click();
    await expect(card).toBeHidden();
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
    await expect(training).toBeChecked();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveJSProperty('open', true);

    // Reopen and leave with Escape; the DEV row is visible and interactive again.
    await page.locator('#pause-guide').click();
    await expect(card).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    await expect(page.locator('#pause-card')).toBeVisible();
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
    await expect(training).toBeChecked();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveJSProperty('open', true);
    const hitboxes = page.locator('#hitboxes');
    await expect(training).toBeVisible();
    await expect(hitboxes).toBeVisible();
    const devReachable = await training.evaluate((input) => {
      const r = input.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === input || (!!hit && input.closest('label')?.contains(hit) === true);
    });
    expect(devReachable).toBe(true);
    await expect(hitboxes).not.toBeChecked();
    await hitboxes.click();
    await expect(hitboxes).toBeChecked();
    await expect(training).toBeChecked();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveJSProperty('open', true);
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  });
}
