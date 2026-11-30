import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';

const duration = (id: string) => scenes.find((scene) => scene.id === id)!.duration;
const arena = (page: Page) => page.locator('#arena');
const card = (page: Page) => page.locator('#guide-card');

/** Root game → intro skip → both story scenes → the real Worker fight. */
async function openFight(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto('./');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'intro');
  await page.locator('#skip-intro').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 20000 });
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

async function openGuide(page: Page): Promise<void> {
  await arena(page).focus();
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(card(page)).toBeVisible();
}

const state = (page: Page) => page.evaluate(() => {
  const canvas = document.querySelector('#arena') as HTMLCanvasElement;
  const pick = (key: string) => canvas.getAttribute(`data-${key}`) ?? '';
  return {
    phase: pick('phase'), time: pick('time'),
    playerX: pick('player-x'), workerX: pick('worker-x'),
    playerHp: document.querySelector('#player-hp')?.textContent ?? '',
    workerHp: document.querySelector('#worker-hp')?.textContent ?? '',
    timer: document.querySelector('#timer')?.textContent ?? '',
  };
});

/** Normalized viewport rect, measured on the visible DOM box. */
const normalized = (
  box: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number },
) => ({
  x: box.x / viewport.width, y: box.y / viewport.height,
  width: box.width / viewport.width, height: box.height / viewport.height,
});

test('the embedded guide is a viewport spread with every row, category and exit on screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop geometry contract');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1672, height: 941 });
  await openFight(page);
  await arena(page).focus();
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  const before = await state(page);
  await page.locator('#pause-guide').click();
  await expect(card(page)).toBeVisible();
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  await page.locator('#guide-list .guide-item[data-id="ram"]').click();
  await expect(card(page)).toHaveAttribute('data-entry', 'ram');
  await expect(card(page)).toHaveAttribute('data-device', 'keyboard');

  const geometry = await page.evaluate(() => {
    const box = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const rows = Array.from(document.querySelectorAll('#guide-list .guide-item')).map((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    });
    const tabs = Array.from(document.querySelectorAll('#guide-groups .guide-tab')).map((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
    });
    const font = (selector: string) => Number.parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize);
    const card = document.querySelector('#guide-card') as HTMLElement;
    const list = document.querySelector('#guide-list') as HTMLElement;
    const arena = document.querySelector('.arena-shell')!.getBoundingClientRect();
    return {
      viewport: { width: innerWidth, height: innerHeight },
      card: box('#guide-card'), table: box('#guide-list'), preview: box('.guide-stage'),
      arena: { x: arena.x, y: arena.y, width: arena.width, height: arena.height },
      rows, tabs,
      scroll: {
        pageWidth: document.documentElement.scrollWidth,
        pageHeight: document.documentElement.scrollHeight,
        cardX: card.scrollWidth - card.clientWidth,
        cardY: card.scrollHeight - card.clientHeight,
        listY: list.scrollHeight - list.clientHeight,
      },
      fonts: {
        row: font('#guide-list .guide-item-name'), keycap: font('#guide-list .guide-key'),
        nav: font('.guide-nav'), operators: font('.guide-operators'), legend: font('.guide-legend'),
        title: font('#guide-card h2'),
      },
      rowCount: rows.length,
      tabCount: tabs.length,
      back: box('#guide-back'),
    };
  });

  const c = normalized(geometry.card!, geometry.viewport);
  expect(c.x).toBeCloseTo(0.040, 1);
  expect(c.y).toBeCloseTo(0.025, 1);
  expect(c.width).toBeCloseTo(0.920, 1);
  expect(c.height).toBeCloseTo(0.955, 1);
  const table = normalized(geometry.table!, geometry.viewport);
  expect(Math.abs(table.x - 0.070)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(table.y - 0.260)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(table.width - 0.415)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(table.height - 0.595)).toBeLessThanOrEqual(0.03);
  const preview = normalized(geometry.preview!, geometry.viewport);
  expect(Math.abs(preview.x - 0.515)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(preview.y - 0.160)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(preview.width - 0.420)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(preview.height - 0.425)).toBeLessThanOrEqual(0.03);

  // The layer is larger than the arena on both axes: it is not the arena card.
  expect(geometry.card!.width).toBeGreaterThan(geometry.arena.width * 1.05);
  expect(geometry.card!.height).toBeGreaterThan(geometry.arena.height * 1.03);

  expect(geometry.rowCount).toBe(11);
  expect(geometry.tabCount).toBe(4);
  for (const row of geometry.rows) {
    expect(row.top).toBeGreaterThanOrEqual(geometry.card!.y);
    expect(row.bottom).toBeLessThanOrEqual(geometry.card!.y + geometry.card!.height);
    expect(row.bottom).toBeLessThanOrEqual(geometry.viewport.height);
    expect(row.right).toBeLessThanOrEqual(geometry.viewport.width);
  }
  for (const tab of geometry.tabs) {
    expect(tab.top).toBeGreaterThanOrEqual(geometry.card!.y);
    expect(tab.bottom).toBeLessThanOrEqual(geometry.card!.y + geometry.card!.height);
  }
  expect(geometry.scroll.cardY).toBeLessThanOrEqual(1);
  expect(geometry.scroll.listY).toBeLessThanOrEqual(1);
  expect(geometry.scroll.pageWidth).toBeLessThanOrEqual(geometry.viewport.width);
  expect(geometry.scroll.pageHeight).toBeLessThanOrEqual(geometry.viewport.height);
  expect(geometry.back).not.toBeNull();
  expect(geometry.back!.y + geometry.back!.height).toBeLessThanOrEqual(geometry.viewport.height);

  expect(geometry.fonts.row).toBeGreaterThanOrEqual(25);
  expect(geometry.fonts.row).toBeLessThanOrEqual(31);
  expect(geometry.fonts.keycap).toBeGreaterThanOrEqual(24);
  expect(geometry.fonts.nav).toBeGreaterThanOrEqual(18);
  expect(geometry.fonts.operators).toBeGreaterThanOrEqual(18);
  expect(geometry.fonts.legend).toBeGreaterThanOrEqual(18);
  expect(geometry.fonts.title).toBeGreaterThanOrEqual(60);

  // The bottom row does not scroll the categories or the top rows away.
  await page.locator('#guide-list .guide-item[data-id="counter"]').click();
  await expect(card(page)).toHaveAttribute('data-entry', 'counter');
  await expect(page.locator('#guide-list .guide-item').first()).toBeInViewport();
  await expect(page.locator('#guide-groups .guide-tab').first()).toBeInViewport();
  const afterLast = await page.evaluate(() => {
    const card = document.querySelector('#guide-card') as HTMLElement;
    const list = document.querySelector('#guide-list') as HTMLElement;
    return {
      cardY: card.scrollHeight - card.clientHeight,
      listY: list.scrollHeight - list.clientHeight,
      rowTop: document.querySelector('#guide-list .guide-item')!.getBoundingClientRect().top,
    };
  });
  expect(afterLast.cardY).toBeLessThanOrEqual(1);
  expect(afterLast.listY).toBeLessThanOrEqual(1);
  expect(afterLast.rowTop).toBeGreaterThanOrEqual(geometry.card!.y);

  // Back to pause: the fight never resumed, nothing in the live state moved.
  await page.keyboard.press('Escape');
  await expect(card(page)).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  expect(await state(page)).toEqual(before);

  // A held attack never leaks from the guide into the resumed fight.
  await page.locator('#pause-guide').click();
  await expect(card(page)).toBeVisible();
  await page.keyboard.down('j');
  await page.keyboard.press('Escape');
  await expect(card(page)).toBeHidden();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(600);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await page.keyboard.up('j');
  expect(errors).toEqual([]);
});

test('the embedded guide stays inside the phone viewport and keeps the exit reachable', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch layout contract');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openFight(page);
  await openGuide(page);
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  await page.locator('#guide-list .guide-item[data-id="crouchSweep"]').click();
  await expect(card(page)).toHaveAttribute('data-entry', 'crouchSweep');
  await expect(card(page)).toHaveAttribute('data-device', 'touch');

  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    const metrics = await page.evaluate(() => {
      const card = document.querySelector('#guide-card') as HTMLElement;
      const rect = card.getBoundingClientRect();
      const font = (selector: string) => Number.parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize);
      const target = (selector: string) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return { width: box.width, height: box.height };
      };
      return {
        viewport: { width: innerWidth, height: innerHeight },
        card: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        scrollWidth: document.documentElement.scrollWidth,
        cardOverflow: card.scrollWidth - card.clientWidth,
        row: font('#guide-list .guide-item-name'),
        note: font('#guide-use'),
        tab: target('#guide-groups .guide-tab'),
        rowTarget: target('#guide-list .guide-item'),
        back: target('#guide-back'),
        backTop: document.querySelector('#guide-back')!.getBoundingClientRect().top,
      };
    });
    expect(metrics.card.x).toBeGreaterThanOrEqual(0);
    expect(metrics.card.y).toBeGreaterThanOrEqual(0);
    expect(metrics.card.x + metrics.card.width).toBeLessThanOrEqual(width + 1);
    expect(metrics.card.y + metrics.card.height).toBeLessThanOrEqual(height + 1);
    expect(metrics.scrollWidth).toBeLessThanOrEqual(width);
    expect(metrics.cardOverflow).toBeLessThanOrEqual(1);
    expect(metrics.row).toBeGreaterThanOrEqual(16);
    expect(metrics.note).toBeGreaterThanOrEqual(16);
    expect(metrics.tab.height).toBeGreaterThanOrEqual(44);
    expect(metrics.rowTarget.height).toBeGreaterThanOrEqual(44);
    expect(metrics.back.height).toBeGreaterThanOrEqual(44);

    await page.locator('#guide-back').scrollIntoViewIfNeeded();
    const box = await page.locator('#guide-back').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(height);
  }
  await page.locator('#guide-back').click();
  await expect(card(page)).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
});
