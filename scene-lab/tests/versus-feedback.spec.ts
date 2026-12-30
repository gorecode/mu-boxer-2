import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { pinRoundSeed } from './round-seed.ts';
import { verificationDirectory } from './verification-frames.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

const landscape = { width: 844, height: 390 };
const zoomed = { width: 422, height: 195 };
const capture = (page: Page, name: string) => page.screenshot({
  path: path.join(verificationDirectory(test.info(), 'quick-fight'), `${name}.png`),
});

async function start(page: Page, locale: 'ru' | 'en', touch = false): Promise<void> {
  await pinRoundSeed(page);
  await page.addInitScript(locale => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty: 'street', soundEnabled: false, dev: { showHitboxes: false },
  })), locale);
  await page.clock.install({ time: new Date('2026-12-30T09:00:00Z') });
  await page.goto(`${harness.previewBase}/game.html?lang=${locale}&renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-30T10:00:00Z'));
  for (const id of ['versus', 'versus-mode-cpu', 'versus-seat-p1', 'versus-ready-p1']) {
    const button = page.locator('#' + id);
    if (touch) await button.tap();
    else await button.click();
  }
  await confirmArenaStep(page, { touch });
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  const arena = page.locator('#arena');
  for (let i = 0; i < 160 && await arena.getAttribute('data-phase') !== 'fighting'; i++) await page.clock.runFor(50);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#player-technique')).toBeHidden();
}

async function reachSpin(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  for (let i = 0; i < 60 && !await arena.getAttribute('data-worker-action'); i++) await page.clock.runFor(50);
  await expect(arena).toHaveAttribute('data-worker-action', 'spin');
  await expect(arena).toHaveAttribute('data-worker-cel', 'windup');
  await expect(page.locator('#fight-hint')).toBeEmpty();
}

async function readable(page: Page, expected: RegExp[]): Promise<void> {
  const labels = page.locator('#player-technique > span:visible');
  await expect(labels).toHaveText(expected);
  const clipped = await labels.evaluateAll(elements => elements.filter(el => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.left < 0 || rect.right > innerWidth ||
        rect.top < 0 || rect.bottom > innerHeight || el.scrollWidth > el.clientWidth + 1) return true;
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect();
    if (text.width <= 0 || text.left < rect.left - 1 || text.right > rect.right + 1) return true;
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const bounds = parent.getBoundingClientRect();
      const style = getComputedStyle(parent);
      if (style.overflowX !== 'visible' && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) return true;
      if (style.overflowY !== 'visible' && (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1)) return true;
    }
    return elements.some(other => {
      const b = other.getBoundingClientRect();
      return other !== el && b.left < rect.right && b.right > rect.left && b.top < rect.bottom && b.bottom > rect.top;
    });
  }).map(el => el.textContent));
  expect(clipped).toEqual([]);
}

for (const locale of ['ru', 'en'] as const) {
  test(`Quick Fight keeps both moves visible and invites a real counter after guard in ${locale}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'keyboard seats and explicit rotation');
    test.setTimeout(120_000);
    await page.setViewportSize(landscape);
    await start(page, locale);
    const spin = locale === 'ru' ? /P2 .*ВЕРТУШКА/ : /P2 .*SPIN/;
    const hint = page.locator('#fight-hint');
    const arena = page.locator('#arena');
    await reachSpin(page);
    await page.keyboard.press('KeyJ');
    await page.clock.runFor(50);
    const pair = [locale === 'ru' ? /P1 .*ДЖЕБ/ : /P1 .*JAB/, spin];
    for (const size of [landscape, zoomed, { width: 320, height: 568 }, { width: 1366, height: 768 }, landscape]) {
      await page.setViewportSize(size);
      await page.clock.runFor(32);
      await readable(page, pair);
      const frame = await arena.boundingBox();
      const labels = await page.locator('#player-technique').boundingBox();
      if (size === zoomed || size.width < size.height) expect(labels!.y).toBeGreaterThanOrEqual(frame!.y + frame!.height);
      else {
        expect(labels!.x).toBeGreaterThanOrEqual(frame!.x);
        expect(labels!.x + labels!.width).toBeLessThanOrEqual(frame!.x + frame!.width);
        expect(labels!.y + labels!.height).toBeLessThanOrEqual(frame!.y + frame!.height);
      }
      await capture(page, `keys-${locale}-both-${size.width}`);
    }
    await page.keyboard.down('KeyL');
    await page.clock.runFor(850);
    await expect(arena).toHaveAttribute('data-worker-cel', 'active');
    await expect(hint).toBeEmpty();
    for (let i = 0; i < 30 && await arena.getAttribute('data-worker-cel') === 'active'; i++) {
      await expect(hint).toBeEmpty();
      await page.clock.runFor(50);
    }
    await readable(page, [locale === 'ru' ? /ОТПУСТИ БЛОК/ : /RELEASE BLOCK/, spin]);
    await capture(page, `keys-${locale}-guard-844`);
    await page.keyboard.up('KeyL');
    await page.clock.runFor(50);
    await readable(page, [locale === 'ru' ? /ОТВЕТЬ СЕЙЧАС/ : /COUNTER NOW/, spin]);
    const hp = () => page.locator('#worker-health').getAttribute('aria-valuenow').then(Number);
    const before = await hp();
    await page.keyboard.press('KeyJ');
    await page.clock.runFor(240);
    await expect(hint).toBeEmpty();
    expect(await hp()).toBeLessThan(before);
    await page.keyboard.press('Escape');
    await page.locator('#versus-quit').click();
    await expect(page.locator('#menu')).toBeVisible();
  });
}

async function targets(page: Page) {
  return page.evaluate(() => {
    const primary = ['left', 'right', 'down', 'up', 'light', 'heavy', 'block', 'dodge', 'leadKick', 'rearKick'];
    return ['#arena', ...primary.map(input => `.touch-controls [data-input="${input}"]`)].map(selector => {
      const node = document.querySelector(selector)!;
      const { x, y, width, height, bottom } = node.getBoundingClientRect();
      const clip = node.closest('.technique-controls')?.getBoundingClientRect();
      if (selector !== '#arena' && (width < 44 || height < 44 || bottom > (clip?.bottom ?? innerHeight) + 1 ||
          !node.contains(document.elementFromPoint(x + width / 2, y + height / 2)))) {
        throw new Error(`unreachable ${selector} at ${x},${y} (${width}×${height})`);
      }
      return [x, y, width, height];
    }).flat();
  });
}

test.describe('Quick Fight touch feedback', () => {
  test.use({ hasTouch: true });
  for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    test(`arena and controls stay put through simultaneous moves at ${size.width}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit touch matrix');
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      await start(page, 'ru', true);
      const idle = await targets(page);
      const stable = async () => {
        const current = await targets(page);
        expect(Math.max(...current.map((value, i) => Math.abs(value - idle[i])))).toBeLessThanOrEqual(1);
      };
      const attack = page.locator('.touch-controls [data-input="light"]');
      await capture(page, `touch-ru-idle-${size.width}`);
      await attack.tap();
      await page.clock.runFor(80);
      await readable(page, [/P1 .*ДЖЕБ/]);
      await stable();
      await page.clock.runFor(620);
      await expect(page.locator('#player-technique')).toBeHidden();
      await stable();
      await reachSpin(page);
      await stable();
      await attack.tap();
      await page.clock.runFor(50);
      await readable(page, [/P1 .*ВТОРОЙ ЛЁГКИЙ/, /P2 .*ВЕРТУШКА/]);
      await stable();
      await capture(page, `touch-ru-both-${size.width}`);
      for (const viewport of [landscape, zoomed]) {
        await page.setViewportSize(viewport);
        await readable(page, [/P1 .*ВТОРОЙ ЛЁГКИЙ/, /P2 .*ВЕРТУШКА/]);
        await targets(page);
      }
      await page.setViewportSize(size);
      await stable();
      await page.clock.runFor(2400);
      await stable();
      await page.locator('#pause').tap();
      await expect(page.locator('#player-technique')).toBeHidden();
      await page.locator('#versus-quit').tap();
      await expect(page.locator('#menu')).toBeVisible();
    });
  }
});
