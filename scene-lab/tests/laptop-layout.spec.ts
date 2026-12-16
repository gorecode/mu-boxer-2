import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

// Issue #322: MacBook Pro 2019 laptop conditions. The reproduced conditions are
// CSS-viewports only (retina DPR does not change CSS layout), so the matrix pins
// the measured sizes: windowed/fullscreen scaled resolutions and page-zoom
// equivalents. Geometry and real-input reachability only; no new behavior.
const origin = harness.previewBase;
const settings = JSON.stringify({ version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false } });

const MENU_SIZES = [
  [1280, 700], // 13" windowed
  [853, 467], // 13" windowed at 150% zoom
  [640, 400], // 13" fullscreen at 200% zoom
] as const;

interface Rect { x: number; y: number; w: number; h: number }

async function rectOf(page: Page, selector: string): Promise<Rect> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Missing ${sel}`);
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }, selector);
}

async function rectOfIndex(page: Page, selector: string, index: number): Promise<Rect> {
  return page.evaluate(([sel, i]) => {
    const el = document.querySelectorAll(sel)[i];
    if (!el) throw new Error(`Missing ${sel}[${i}]`);
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }, [selector, index] as const);
}

async function expectReachable(page: Page, selector: string, viewport: { width: number; height: number }): Promise<void> {
  const reached = await page.evaluate(([sel, vw, vh]) => {
    const el = document.querySelector(sel);
    if (!el) return 'missing';
    const r = el.getBoundingClientRect();
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    if (r.width === 0 || r.height === 0) return 'zero-size';
    if (cx < 0 || cy < 0 || cx > vw || cy > vh) return 'outside';
    const hit = document.elementFromPoint(cx, cy);
    return hit && (hit === el || el.contains(hit)) ? 'ok' : `covered-by:${(hit?.id || hit?.className || hit?.tagName || 'none')}`;
  }, [selector, viewport.width, viewport.height] as const);
  expect(reached, `${selector} reachable`).toBe('ok');
}

async function expectOnScreen(page: Page, selector: string, viewport: { width: number; height: number }): Promise<void> {
  const r = await rectOf(page, selector);
  expect(r.y, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(r.y + r.h, `${selector} bottom`).toBeLessThanOrEqual(viewport.height + 0.5);
  expect(r.x, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(r.x + r.w, `${selector} right`).toBeLessThanOrEqual(viewport.width + 0.5);
}

test('the menu keeps every action reachable at MacBook laptop conditions', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'laptop viewport matrix');
  test.setTimeout(120_000);
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  for (const [width, height] of MENU_SIZES) {
    const viewport = { width, height };
    await page.setViewportSize(viewport);
    await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
    await expect(page.locator('#new-game')).toBeVisible();
    const items = page.locator('.game-menu-item');
    const count = await items.count();
    expect(count).toBeGreaterThanOrEqual(5);
    for (let index = 0; index < count; index++) {
      const reached = await page.evaluate(([sel, i, vw, vh]) => {
        const el = document.querySelectorAll(sel)[i];
        if (!el) return 'missing';
        const b = el.getBoundingClientRect();
        const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
        if (cx < 0 || cy < 0 || cx > vw || cy > vh) return 'outside';
        const hit = document.elementFromPoint(cx, cy);
        return hit && (hit === el || el.contains(hit)) ? 'ok' : 'covered';
      }, ['.game-menu-item', index, width, height] as const);
      expect(reached, `menu item ${index} reachable at ${width}x${height}`).toBe('ok');
    }
    await expectReachable(page, '#game-fullscreen', viewport);
    // A menu action never runs under the corner fullscreen control.
    const fs = await rectOf(page, '#game-fullscreen');
    for (let index = 0; index < count; index++) {
      const r = await rectOfIndex(page, '.game-menu-item', index);
      const ox = Math.min(r.x + r.w, fs.x + fs.w) - Math.max(r.x, fs.x);
      const oy = Math.min(r.y + r.h, fs.y + fs.h) - Math.max(r.y, fs.y);
      expect(ox > 1 && oy > 1, `menu item ${index} clear of the fullscreen control`).toBe(false);
    }
    const scroll = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight, innerWidth, innerHeight]);
    expect(scroll[0], `${width}x${height} menu width`).toBeLessThanOrEqual(scroll[2]);
    expect(scroll[1], `${width}x${height} menu height`).toBeLessThanOrEqual(scroll[3]);
    // Live window resize keeps the same contract without a reload.
    await page.setViewportSize({ width: Math.round(width * 0.75), height: Math.round(height * 0.75) });
    await page.waitForTimeout(200);
    await expectReachable(page, '#new-game', { width: Math.round(width * 0.75), height: Math.round(height * 0.75) });
  }
});

test('the versus select keeps seats, roster and exit usable at laptop sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'laptop viewport matrix');
  test.setTimeout(120_000);
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.click('#versus');
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.click('#versus-mode-two');
  await page.waitForTimeout(150);
  await page.click('#versus-seat-p1');
  await page.click('#versus-seat-p2');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  for (const [width, height] of [[1280, 700], [853, 467]] as const) {
    const viewport = { width, height };
    await page.setViewportSize(viewport);
    await page.waitForTimeout(200);
    for (const selector of ['.versus-select-exit', '#versus-seat-p1', '#versus-seat-p2', '#versus-ready-p1', '#versus-ready-p2']) {
      await expectOnScreen(page, selector, viewport);
      await expectReachable(page, selector, viewport);
    }
    const dock = await rectOf(page, '.versus-select-dock');
    for (const [seat, panel] of [['#versus-seat-p1', '.versus-select-portrait-p1'], ['#versus-seat-p2', '.versus-select-portrait-p2']] as const) {
      const r = await rectOf(page, seat);
      const p = await rectOf(page, panel);
      expect(r.x, `${seat} inside its portrait panel`).toBeGreaterThanOrEqual(p.x - 1);
      expect(r.x + r.w, `${seat} inside its portrait panel`).toBeLessThanOrEqual(p.x + p.w + 1);
      expect(r.y + r.h, `${seat} inside its portrait panel`).toBeLessThanOrEqual(p.y + p.h + 1);
    }
    for (const selector of ['.versus-select-roster', '#arena-choices', '#versus-ready-p1', '#versus-cancel-p1']) {
      await expectReachable(page, selector, viewport);
    }
    for (const selector of ['#versus-ready-p1', '#versus-ready-p2']) {
      const r = await rectOf(page, selector);
      expect(r.y, `${selector} inside the dock`).toBeGreaterThanOrEqual(dock.y - 1);
      expect(r.y + r.h, `${selector} inside the dock`).toBeLessThanOrEqual(dock.y + dock.h + 1);
    }
  }
  await page.click('#versus-ready-p1');
  await page.click('#versus-ready-p2');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus', { timeout: 20_000 });
});

test('the standalone fight keeps its first screen intact at laptop sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'laptop viewport matrix');
  test.setTimeout(180_000);
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.goto(`${origin}/fight.html?renderScale=0.25`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 60_000 });
  await page.click('#start');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
  for (const [width, height] of [[1280, 700], [1280, 610], [853, 467]] as const) {
    const viewport = { width, height };
    await page.setViewportSize(viewport);
    await page.waitForTimeout(250);
    await expectOnScreen(page, '.arena-shell', viewport);
    await expectReachable(page, '#pause', viewport);
    const screen = await rectOf(page, '.fight-screen');
    expect(screen.y + screen.h, `${width}x${height} fight first screen`).toBeLessThanOrEqual(height + 1);
    const arena = await rectOf(page, '.arena-shell');
    const toolbar = await rectOf(page, '.toolbar');
    if (height <= 620) {
      expect(arena.x + arena.w, `${width}x${height} arena beside the pause bar`).toBeLessThanOrEqual(toolbar.x + 1);
    } else {
      expect(arena.y + arena.h, `${width}x${height} arena above the pause bar`).toBeLessThanOrEqual(toolbar.y + 1);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause-card')).toBeVisible();
    for (const selector of ['#resume', '#pause-guide', '#pause-restart']) {
      await expectOnScreen(page, selector, viewport);
      await expectReachable(page, selector, viewport);
    }
    await page.click('#resume');
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
  }
});

test('practice keeps the arena, the card controls and the exit on the first screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'laptop viewport matrix');
  test.setTimeout(180_000);
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.goto(`${origin}/practice.html?renderScale=0.25`);
  await expect(page.locator('.practice-page')).toBeVisible();
  await expect(page.locator('#start')).toBeEnabled({ timeout: 60_000 });
  for (const [width, height] of [[1280, 700], [1024, 640], [853, 467]] as const) {
    const viewport = { width, height };
    await page.setViewportSize(viewport);
    await page.waitForTimeout(250);
    await expectOnScreen(page, '.practice-page > .arena-shell', viewport);
    for (const selector of ['.practice-pick select', '.practice-demo-fab', '.practice-actions a[data-practice-exit]']) {
      await expectOnScreen(page, selector, viewport);
      await expectReachable(page, selector, viewport);
    }
    const bar = await rectOf(page, '.practice-page > .toolbar');
    expect(bar.y + bar.h, `${width}x${height} toolbar inside the first screen`).toBeLessThanOrEqual(height + 1);
    const arena = await rectOf(page, '.practice-page > .arena-shell');
    const card = await rectOf(page, '#practice-card');
    const overlapX = Math.min(arena.x + arena.w, card.x + card.w) - Math.max(arena.x, card.x);
    const overlapY = Math.min(arena.y + arena.h, card.y + card.h) - Math.max(arena.y, card.y);
    expect(overlapX > 2 && overlapY > 2, `${width}x${height} arena clear of the lesson card`).toBe(false);
  }
});
