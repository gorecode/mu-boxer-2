import { expect, test, type Page } from '@playwright/test';
import { driveToTimeUp, waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { harness } from '../browser-harness.ts';

/**
 * Issue #624: the versus HUD kept the granted shepherd call as a 1×1 clipped
 * name-row span, so the Officer's remaining call could not be read during a
 * fight. The counter now owns a real box beside the seat HUD. The checks read
 * geometry, clip and neighbour overlap instead of Playwright's `toBeVisible`,
 * which a 1×1 clipped node already satisfies. Real keyboard input spends the
 * call, the fake clock runs the round out and launches the next one.
 */
const origin = harness.previewBase;
const desktopOnly = (project: string): void => {
  test.skip(project !== 'desktop', 'explicit viewport and keyboard matrix');
};
const settings = (locale: 'ru' | 'en'): string => JSON.stringify({
  version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
});

/** One versus launch with an explicit per-seat character and mode, frozen fake clock. */
async function openLineup(
  page: Page,
  locale: 'ru' | 'en',
  p1: string,
  p2: string,
  mode: 'two' | 'cpu' = 'two',
  touch = false,
): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(locale));
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=${locale}`);
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));
  const press = (selector: string) => touch ? page.locator(selector).tap() : page.locator(selector).click();
  await expect(page.locator('#versus')).toBeVisible();
  await press('#versus');
  await expect(page.locator('#versus-select')).toBeVisible();
  await press(mode === 'cpu' ? '#versus-mode-cpu' : '#versus-mode-two');
  await press('#versus-seat-p1');
  await press(`#versus-card-${p1}`);
  if (mode === 'two') {
    await press('#versus-seat-p2');
    await press(`#versus-card-${p2}`);
    await press('#versus-ready-p1');
    await press('#versus-ready-p2');
  } else {
    await press('#versus-ready-p1');
    await press(`#versus-card-${p2}`);
    await press('#versus-ready-p2');
  }
  await expect(page.locator('body')).toHaveAttribute('data-lineup', `${p1}-${p2}`);
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

interface Box { left: number; top: number; width: number; height: number; right: number; bottom: number }

interface CounterReading {
  text: string;
  label: string;
  value: string;
  aria: string;
  box: Box;
  valueBox: Box;
  violations: string[];
  overlaps: string[];
}

/** The visible box, the rendering style and every clipping ancestor of one seat's call. */
async function readCounter(page: Page, seat: 'player' | 'worker'): Promise<CounterReading> {
  return page.evaluate(seatName => {
    const node = document.getElementById(`${seatName}-dog`);
    if (!node) throw new Error(`missing #${seatName}-dog`);
    const value = document.getElementById(`${seatName}-dog-value`);
    if (!value) throw new Error(`missing #${seatName}-dog-value`);
    const rect = node.getBoundingClientRect();
    const valueRect = value.getBoundingClientRect();
    const style = getComputedStyle(node);
    const violations: string[] = [];
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      violations.push(`not rendered: display ${style.display}, visibility ${style.visibility}, opacity ${style.opacity}`);
    }
    if (style.clipPath !== 'none') violations.push(`own clip-path ${style.clipPath}`);
    if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
      violations.push(`own overflow ${style.overflowX}/${style.overflowY}`);
    }
    const name = (element: Element): string => element.id ? `#${element.id}` : element.className ? `.${String(element.className).split(' ')[0]}` : element.tagName.toLowerCase();
    for (let element = node.parentElement; element; element = element.parentElement) {
      const ancestor = getComputedStyle(element);
      if (ancestor.clipPath !== 'none') violations.push(`ancestor ${name(element)} clip-path ${ancestor.clipPath}`);
      const clippedX = ancestor.overflowX !== 'visible';
      const clippedY = ancestor.overflowY !== 'visible';
      if (!clippedX && !clippedY) continue;
      const bounds = element.getBoundingClientRect();
      if ((clippedX && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) ||
          (clippedY && (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1))) {
        violations.push(`ancestor ${name(element)} clips ${ancestor.overflowX}/${ancestor.overflowY}`);
      }
    }
    const shell = document.querySelector('.arena-shell')!.getBoundingClientRect();
    if (rect.left < shell.left - 1 || rect.right > shell.right + 1 || rect.top < shell.top - 1 || rect.bottom > shell.bottom + 1) {
      violations.push('outside the visible arena');
    }
    const sides = seatName === 'player'
      ? ['.player-hud .name-row strong', '.player-hud .health-track', '.player-hud .guard-track']
      : ['.worker-hud .name-row strong', '.worker-hud .health-track', '.worker-hud .guard-track'];
    const neighbours = [...sides, '.round-clock', '#pause', '.versus-pips'];
    const overlaps: string[] = [];
    for (const selector of neighbours) {
      const other = document.querySelector(selector);
      if (!other) continue;
      const otherStyle = getComputedStyle(other);
      if (otherStyle.display === 'none' || otherStyle.visibility === 'hidden') continue;
      const bounds = other.getBoundingClientRect();
      const width = Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left);
      const height = Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top);
      if (width > 0.5 && height > 0.5) overlaps.push(selector);
    }
    return {
      text: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
      label: (node.querySelector('.dog-calls-label')?.textContent ?? '').trim(),
      value: (value.textContent ?? '').trim(),
      aria: node.getAttribute('aria-label') ?? '',
      box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom },
      valueBox: { left: valueRect.left, top: valueRect.top, width: valueRect.width, height: valueRect.height, right: valueRect.right, bottom: valueRect.bottom },
      violations,
      overlaps,
    };
  }, seat);
}

/** A readable counter: real size, no clip, no overlap and the localized label with its count. */
async function expectReadableCounter(page: Page, seat: 'player' | 'worker', count: string, label: string): Promise<void> {
  const reading = await readCounter(page, seat);
  expect(reading.violations, `${seat}: the box is visible and unclipped`).toEqual([]);
  expect(reading.overlaps, `${seat}: the box clears the seat HUD and clock`).toEqual([]);
  expect(reading.box.width, `${seat}: a readable width`).toBeGreaterThanOrEqual(30);
  expect(reading.box.height, `${seat}: a readable height`).toBeGreaterThanOrEqual(10);
  expect(reading.label, `${seat}: the localized label`).toBe(label);
  expect(reading.value, `${seat}: the authoritative call count`).toBe(count);
  expect(reading.text, `${seat}: label and count share the box`).toBe(`${label} ${count}`);
  expect(reading.aria, `${seat}: the count is announced`).toContain(count);
  expect(reading.valueBox.width, `${seat}: the count is drawn inside the box`).toBeGreaterThan(0);
  expect(reading.valueBox.left, `${seat}: the count starts inside the box`).toBeGreaterThanOrEqual(reading.box.left - 0.5);
  expect(reading.valueBox.right, `${seat}: the count ends inside the box`).toBeLessThanOrEqual(reading.box.right + 0.5);
}

test('the granted call is a visible, unclipped seat counter at desktop and touch landscape sizes', async ({ page }, info) => {
  desktopOnly(info.project.name);
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openLineup(page, 'ru', 'officer', 'boxer', 'cpu');
  await expect(page.locator('#player-dog')).toBeVisible();
  await expect(page.locator('#worker-dog')).toBeHidden();
  expect(await page.locator('#arena').getAttribute('data-player-dog')).toBe('1');
  expect(await page.locator('#arena').getAttribute('data-worker-dog')).toBe('');
  await expectReadableCounter(page, 'player', '1', 'СОБАКА');
  await page.screenshot({ path: info.outputPath('versus-dog-1366x768-ru-fighting.png') });

  await page.setViewportSize({ width: 844, height: 390 });
  await expectReadableCounter(page, 'player', '1', 'СОБАКА');
  await page.screenshot({ path: info.outputPath('versus-dog-844x390-ru-fighting.png') });

  // The narrow check is for clipping and overlap; the counter keeps its box.
  await page.setViewportSize({ width: 320, height: 568 });
  await expectReadableCounter(page, 'player', '1', 'СОБАКА');
  await page.screenshot({ path: info.outputPath('versus-dog-320x568-ru-fighting.png') });
});

test('one call spends only that seat, pause keeps zero and the next round restores one', async ({ page }, info) => {
  desktopOnly(info.project.name);
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  // Two Officers make the per-seat spend observable: P2 owns the same call and never asks.
  await openLineup(page, 'ru', 'officer', 'officer');
  await expectReadableCounter(page, 'player', '1', 'СОБАКА');
  await expectReadableCounter(page, 'worker', '1', 'СОБАКА');

  // The real Officer chord: hold up, press heavy, release up.
  await page.keyboard.down('KeyW');
  await page.clock.runFor(60);
  await page.keyboard.press('KeyK');
  await page.clock.runFor(60);
  await page.keyboard.up('KeyW');
  for (let i = 0; i < 30 && (await page.locator('#player-dog-value').textContent()) !== '0'; i++) await page.clock.runFor(100);
  await expect(page.locator('#player-dog-value')).toHaveText('0');
  await expectReadableCounter(page, 'player', '0', 'СОБАКА');
  await expectReadableCounter(page, 'worker', '1', 'СОБАКА');
  expect(await page.locator('#arena').getAttribute('data-player-dog')).toBe('0');
  expect(await page.locator('#arena').getAttribute('data-worker-dog')).toBe('1');
  await page.screenshot({ path: info.outputPath('versus-dog-spent-1366x768-ru.png') });

  // Pause preserves the spent call on that seat only.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#player-dog-value')).toHaveText('0');
  await expect(page.locator('#worker-dog-value')).toHaveText('1');
  expect(await page.locator('#arena').getAttribute('data-player-dog')).toBe('0');
  expect(await page.locator('#arena').getAttribute('data-worker-dog')).toBe('1');

  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await driveToTimeUp(page);
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  await expectReadableCounter(page, 'player', '1', 'СОБАКА');
  await expectReadableCounter(page, 'worker', '1', 'СОБАКА');
  expect(await page.locator('#arena').getAttribute('data-player-dog')).toBe('1');
  expect(await page.locator('#arena').getAttribute('data-worker-dog')).toBe('1');
});

test('a fighter without the dog grant has no call counter', async ({ page }, info) => {
  desktopOnly(info.project.name);
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openLineup(page, 'ru', 'boxer', 'worker', 'cpu');
  await expect(page.locator('#player-dog')).toBeHidden();
  await expect(page.locator('#worker-dog')).toBeHidden();
  expect(await page.locator('#arena').getAttribute('data-player-dog')).toBe('');
  expect(await page.locator('#arena').getAttribute('data-worker-dog')).toBe('');
});

test.describe('touch landscape', () => {
  test.use({ hasTouch: true });

  test('the counter stays in the narrowed arena beside the touch panel', async ({ page }, info) => {
    desktopOnly(info.project.name);
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 844, height: 390 });
    await openLineup(page, 'ru', 'officer', 'boxer', 'cpu', true);
    await expect(page.locator('.versus-fight')).toHaveAttribute('data-touch-seat', 'p1');
    await expect(page.locator('[data-input="dogSummon"]')).toBeVisible();
    await expectReadableCounter(page, 'player', '1', 'СОБАКА');
    const columns = await page.evaluate(() => {
      const rect = (selector: string): Box => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return { left: box.left, top: box.top, width: box.width, height: box.height, right: box.right, bottom: box.bottom };
      };
      return { arena: rect('.arena-shell'), panel: rect('.touch-controls') };
    });
    expect(columns.arena.right, 'the arena ends before the touch panel').toBeLessThanOrEqual(columns.panel.left + 1);
    expect(columns.panel.width, 'the touch panel keeps its own column').toBeGreaterThan(180);
    await page.screenshot({ path: info.outputPath('versus-dog-844x390-touch-fighting.png') });
  });
});
