import { expect, test, type Page } from '@playwright/test';

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };
type LinkMetrics = Rect & { text: string; scrollWidth: number; clientWidth: number; hit: boolean };
type MastheadMetrics = { header: Rect; links: LinkMetrics[]; pageOverflow: boolean };

const narrowViewports = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
];

const pages = [
  { path: './scenes.html' },
];

async function readMasthead(page: Page): Promise<MastheadMetrics> {
  return page.evaluate(() => {
    const toRect = (box: DOMRect): Rect => ({
      left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height,
    });
    const header = document.querySelector<HTMLElement>('header.masthead');
    if (!header) throw new Error('masthead is missing');
    const links = [...header.querySelectorAll<HTMLAnchorElement>('a')].map((link) => {
      const box = link.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return {
        ...toRect(box),
        text: (link.textContent ?? '').trim().replace(/\s+/g, ' '),
        scrollWidth: link.scrollWidth,
        clientWidth: link.clientWidth,
        hit: hit === link || link.contains(hit),
      };
    });
    return {
      header: toRect(header.getBoundingClientRect()),
      links,
      pageOverflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
}

function expectReadableHeader(metrics: MastheadMetrics, viewport: { width: number; height: number }): void {
  expect(metrics.pageOverflow, 'page must not scroll horizontally').toBe(false);
  expect(metrics.links.length, 'wordmark and the two game links are present').toBe(3);
  expect(metrics.links.map((link) => link.text), 'wordmark, menu and play links').toEqual(['МЕСТЬ БОКСЁРА II', 'В МЕНЮ', 'Играть']);
  for (const link of metrics.links) {
    expect(link.width, `${link.text} is a 44px touch target`).toBeGreaterThanOrEqual(44);
    expect(link.height, `${link.text} is a 44px touch target`).toBeGreaterThanOrEqual(44);
    expect(link.left, `${link.text} starts inside the viewport`).toBeGreaterThanOrEqual(0);
    expect(link.right, `${link.text} ends inside the viewport`).toBeLessThanOrEqual(viewport.width);
    expect(link.top, `${link.text} starts inside the header`).toBeGreaterThanOrEqual(metrics.header.top);
    expect(link.bottom, `${link.text} ends inside the header`).toBeLessThanOrEqual(metrics.header.bottom + 0.5);
    expect(link.scrollWidth, `${link.text} text is not clipped`).toBeLessThanOrEqual(link.clientWidth + 1);
    expect(link.hit, `${link.text} is not covered by another element`).toBe(true);
  }
  for (let index = 0; index < metrics.links.length; index += 1) {
    for (let other = index + 1; other < metrics.links.length; other += 1) {
      const first = metrics.links[index]!;
      const second = metrics.links[other]!;
      const overlapX = Math.min(first.right, second.right) - Math.max(first.left, second.left);
      const overlapY = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
      expect(overlapX > 0.5 && overlapY > 0.5, `${first.text} and ${second.text} must not overlap`).toBe(false);
      if (overlapY > 0.5) {
        expect(overlapX, `${first.text} and ${second.text} keep a clear gap`).toBeLessThanOrEqual(-8);
      } else {
        expect(overlapY, `${first.text} and ${second.text} keep a clear row gap`).toBeLessThanOrEqual(-6);
      }
    }
  }
  const wordmark = metrics.links[0]!;
  expect(wordmark.height, 'the wordmark stays on one compact line').toBeLessThanOrEqual(46);
  if (viewport.width <= 760) {
    const navigation = metrics.links.slice(1);
    expect(navigation.every(link => link.top >= wordmark.bottom + 5), 'actions move below the wordmark when the row is too narrow').toBe(true);
  }
}

for (const target of pages) {
  for (const viewport of narrowViewports) {
    test(`${target.path} masthead separates the wordmark and actions at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(target.path);
      await expect(page.locator('header.masthead')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Играть' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Компактный вид' })).toBeVisible();
      expectReadableHeader(await readMasthead(page), viewport);
      const toggle = await page.locator('#view-toggle').boundingBox();
      expect(toggle!.width).toBeGreaterThanOrEqual(44);
      expect(toggle!.height).toBeGreaterThanOrEqual(44);
      expect(toggle!.x).toBeGreaterThanOrEqual(0);
      expect(toggle!.x + toggle!.width).toBeLessThanOrEqual(viewport.width);
    });
  }
}

test('narrow masthead keeps the game route and the view switch working', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./scenes.html');
  await expect(page.getByRole('link', { name: 'Играть' })).toHaveAttribute('href', './game.html');
  await expect(page.locator('a[href*="film"]')).toHaveCount(0);
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'montage');
  await page.locator('#view-toggle').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'compact');
  await expect(page.locator('#view-toggle')).toHaveText('Монтажный лист');
  await page.locator('#view-toggle').click();
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'montage');
});

test.describe('touch input', () => {
  test.use({ hasTouch: true });

  test('narrow masthead actions respond to touch and remain reachable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('./scenes.html');
    await page.locator('#view-toggle').tap();
    await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'compact');
    await page.locator('#view-toggle').tap();
    await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'montage');
  });
});

test('keyboard focus reaches every narrow masthead action with a visible outline', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./scenes.html');
  const focused: string[] = [];
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press('Tab');
    const state = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element) return null;
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return {
        tag: element.tagName,
        text: (element.textContent ?? '').trim().replace(/\s+/g, ' '),
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth),
        left: box.left, top: box.top, right: box.right, bottom: box.bottom,
        viewportWidth: innerWidth, viewportHeight: innerHeight,
      };
    });
    expect(state).not.toBeNull();
    expect(state!.tag).toBe(index < 3 ? 'A' : 'BUTTON');
    expect(state!.outlineStyle).not.toBe('none');
    expect(state!.outlineWidth).toBeGreaterThanOrEqual(2);
    expect(state!.left).toBeGreaterThanOrEqual(0);
    expect(state!.top).toBeGreaterThanOrEqual(0);
    expect(state!.right).toBeLessThanOrEqual(state!.viewportWidth);
    expect(state!.bottom).toBeLessThanOrEqual(state!.viewportHeight);
    focused.push(state!.text);
  }
  expect(focused).toEqual(['МЕСТЬ БОКСЁРА II', 'В МЕНЮ', 'Играть', 'Компактный вид']);
});

test('rotating an open scene keeps the masthead separated and the transport in view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./scenes.html');
  await expect(page.locator('header.masthead')).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  expectReadableHeader(await readMasthead(page), { width: 844, height: 390 });
  const transport = await page.locator('.transport-row').boundingBox();
  expect(transport).not.toBeNull();
  expect(transport!.y + transport!.height).toBeLessThanOrEqual(390);
});

test('200% page zoom equivalent keeps the masthead readable', async ({ page }) => {
  await page.setViewportSize({ width: 683, height: 384 });
  await page.goto('./scenes.html');
  expectReadableHeader(await readMasthead(page), { width: 683, height: 384 });
  const header = await page.locator('header.masthead').boundingBox();
  expect(header!.height).toBeLessThan(160);
  await page.locator('#view-toggle').click();
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'compact');
  expectReadableHeader(await readMasthead(page), { width: 683, height: 384 });
});
