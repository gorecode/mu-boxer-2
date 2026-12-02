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
  expect(Math.abs(table.x - 0.072)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(table.y - 0.209)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(table.width - 0.407)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(table.height - 0.681)).toBeLessThanOrEqual(0.03);
  const preview = normalized(geometry.preview!, geometry.viewport);
  expect(Math.abs(preview.x - 0.511)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(preview.y - 0.106)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(preview.width - 0.425)).toBeLessThanOrEqual(0.03);
  expect(Math.abs(preview.height - 0.427)).toBeLessThanOrEqual(0.03);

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
  expect(geometry.fonts.title).toBeGreaterThanOrEqual(44);
  expect(geometry.fonts.title).toBeLessThanOrEqual(58);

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
  const card = page.locator('#guide-card');
  // The sheet opens on the catalog pane; the detail appears after a real pick.
  await expect(card).toHaveAttribute('data-view', 'catalog');
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  await page.locator('#guide-list .guide-item[data-id="crouchSweep"]').click();
  await expect(card).toHaveAttribute('data-entry', 'crouchSweep');
  await expect(card).toHaveAttribute('data-device', 'touch');
  await expect(card).toHaveAttribute('data-view', 'detail');

  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    const metrics = await page.evaluate(() => {
      const card = document.querySelector('#guide-card') as HTMLElement;
      const font = (selector: string) => Number.parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize);
      const target = (selector: string) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      };
      return {
        viewport: { width: innerWidth, height: innerHeight },
        scrollWidth: document.documentElement.scrollWidth,
        cardOverflow: card.scrollWidth - card.clientWidth,
        note: font('#guide-use'),
        tab: target('#guide-groups .guide-tab'),
        back: target('#guide-back'),
        catalog: target('#guide-catalog'),
        pos: target('#guide-move-pos'),
        stage: target('.guide-stage'),
        name: target('#guide-name'),
      };
    });
    expect(metrics.scrollWidth).toBeLessThanOrEqual(width);
    expect(metrics.cardOverflow).toBeLessThanOrEqual(1);
    expect(metrics.note).toBeGreaterThanOrEqual(16);
    expect(metrics.tab.height).toBeGreaterThanOrEqual(44);
    expect(metrics.back.height).toBeGreaterThanOrEqual(44);
    expect(metrics.catalog.height).toBeGreaterThanOrEqual(44);
    for (const box of [metrics.stage, metrics.name, metrics.back, metrics.catalog, metrics.pos]) {
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    }
  }

  // The catalog button returns the list on the same selection, rows stay touch-sized.
  await page.locator('#guide-catalog').click();
  await expect(card).toHaveAttribute('data-view', 'catalog');
  const catalogState = await page.evaluate(() => {
    const list = document.querySelector('#guide-list') as HTMLElement;
    const row = document.querySelector('#guide-list .guide-item') as HTMLElement;
    const name = document.querySelector('#guide-list .guide-item-name') as HTMLElement;
    return {
      rowHeight: row.getBoundingClientRect().height,
      rowFont: Number.parseFloat(getComputedStyle(name).fontSize),
      listScrolls: list.scrollHeight > list.clientHeight,
    };
  });
  expect(catalogState.rowHeight).toBeGreaterThanOrEqual(44);
  expect(catalogState.rowFont).toBeGreaterThanOrEqual(16);
  expect(catalogState.listScrolls).toBe(true);
  await page.locator('#guide-back').click();
  await expect(card).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
});
